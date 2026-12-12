import "server-only";

import type { PrismaClient } from "../../prisma/generated/client";
import { isBlockedEitherWay } from "./conversations";
import { presetAppliesToIntent } from "./presets";
import { hasActivePlan } from "../plans/entitlement";
import { kampalaDay } from "./time";

export const MESSAGE_BODY_MAX_LENGTH = 1000;
export const DAILY_PRESET_LIMIT = 15;

export type SendErrorCode =
  | "UNAVAILABLE"
  | "INVALID_INPUT"
  | "INVALID_PRESET"
  | "INVALID_BODY"
  | "KIND_NOT_ALLOWED"
  | "LOCKED_NO_PLAN"
  | "DAILY_LIMIT";

const ERROR_MESSAGES: Record<SendErrorCode, string> = {
  UNAVAILABLE: "This conversation is not available.",
  INVALID_INPUT: "That message could not be sent.",
  INVALID_PRESET: "That icebreaker is not available.",
  INVALID_BODY: "Write a message between 1 and 1000 characters.",
  KIND_NOT_ALLOWED: "You can't send this type of message.",
  LOCKED_NO_PLAN: "Eluda can't continue this chat on your current plan. Upgrade your plan to keep going.",
  DAILY_LIMIT: "You have reached today's limit of 15 icebreakers. Try again tomorrow.",
};

export class SendError extends Error {
  constructor(readonly code: SendErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = "SendError";
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

type SentMessage = {
  messageId: string;
  conversationId: string;
  recipientId: string;
  seq: number;
  sentAt: Date;
  unlockReason: "NOT_REQUIRED" | "ACTIVE_PLAN_AT_ARRIVAL" | null;
};

export async function sendMessage(
  db: PrismaClient,
  input: { senderId: string; conversationId: string; kind: "PRESET" | "CUSTOM"; presetKey?: string; body?: string; now?: Date },
): Promise<SentMessage> {
  if (typeof input.conversationId !== "string") throw new SendError("UNAVAILABLE");
  if (typeof input.senderId !== "string") throw new SendError("INVALID_INPUT");
  const senderId = input.senderId.toLowerCase();
  const conversationId = input.conversationId.toLowerCase();
  if (!UUID_PATTERN.test(conversationId)) throw new SendError("UNAVAILABLE");
  if ((input.kind !== "PRESET" && input.kind !== "CUSTOM")
    || (input.body !== undefined && typeof input.body !== "string")
    || (input.presetKey !== undefined && typeof input.presetKey !== "string")) {
    throw new SendError("INVALID_INPUT");
  }
  const now = input.now ?? new Date();

  return db.$transaction(async (tx) => {
    const [conversation] = await tx.$queryRaw<Array<{ last_seq: number; user_a_id: string; user_b_id: string }>>`
      UPDATE conversations
      SET last_seq = last_seq + 1
      WHERE id = ${conversationId}::uuid
        AND status = 'OPEN'
        AND (user_a_id = ${senderId}::uuid OR user_b_id = ${senderId}::uuid)
      RETURNING last_seq, user_a_id, user_b_id
    `;
    if (!conversation) throw new SendError("UNAVAILABLE");

    const recipientId = conversation.user_a_id === senderId ? conversation.user_b_id : conversation.user_a_id;
    const users = await tx.user.findMany({
      where: { id: { in: [senderId, recipientId] } },
      select: {
        id: true,
        gender: true,
        deletedAt: true,
        profile: { select: { intent: true } },
      },
    });
    const sender = users.find((user) => user.id === senderId);
    const recipient = users.find((user) => user.id === recipientId);
    if (!sender || !recipient || sender.deletedAt || recipient.deletedAt || sender.gender === recipient.gender) {
      throw new SendError("UNAVAILABLE");
    }
    if (await isBlockedEitherWay(tx, senderId, recipientId)) throw new SendError("UNAVAILABLE");

    if ((input.kind === "PRESET" && (!input.presetKey || input.body !== undefined))
      || (input.kind === "CUSTOM" && (input.body === undefined || input.presetKey !== undefined))) {
      throw new SendError("INVALID_INPUT");
    }

    if (recipient.gender === "MALE") {
      const lockedRecipient = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM users WHERE id = ${recipientId}::uuid FOR SHARE
      `;
      if (lockedRecipient.length === 0) throw new SendError("UNAVAILABLE");
    }

    const senderHasPlan = sender.gender === "MALE" ? await hasActivePlan(tx, senderId, now) : false;
    const recipientHasPlan = recipient.gender === "MALE" ? await hasActivePlan(tx, recipientId, now) : false;

    if (sender.gender === "FEMALE" || senderHasPlan) {
      if (input.kind === "PRESET") throw new SendError("KIND_NOT_ALLOWED");
    } else {
      const recipientHasWritten = await tx.message.findFirst({
        where: { conversationId, senderId: recipientId },
        select: { id: true },
      });
      if (recipientHasWritten) throw new SendError("LOCKED_NO_PLAN");
      if (input.kind === "CUSTOM") throw new SendError("KIND_NOT_ALLOWED");
    }

    let presetKey: string | null = null;
    let body: string | null = null;
    if (input.kind === "CUSTOM") {
      body = input.body!.trim();
      const bodyLength = Array.from(body).length;
      if (bodyLength < 1 || bodyLength > MESSAGE_BODY_MAX_LENGTH) throw new SendError("INVALID_BODY");
    } else {
      if (!input.presetKey || !recipient.profile || !presetAppliesToIntent(input.presetKey, recipient.profile.intent)) {
        throw new SendError("INVALID_PRESET");
      }
      presetKey = input.presetKey;
    }

    if (input.kind === "PRESET") {
      const day = kampalaDay(now);
      // The DAILY_LIMIT wording is a placeholder awaiting owner copy.
      const count = await tx.$queryRaw<Array<{ count: number }>>`
        INSERT INTO icebreaker_daily_counts (user_id, day, count)
        VALUES (${senderId}::uuid, ${day}::date, 1)
        ON CONFLICT (user_id, day) DO UPDATE
        SET count = icebreaker_daily_counts.count + 1
        WHERE icebreaker_daily_counts.count < ${DAILY_PRESET_LIMIT}
        RETURNING count
      `;
      if (count.length === 0) throw new SendError("DAILY_LIMIT");
    }

    const [message] = await tx.$queryRaw<Array<{ id: string; conversation_id: string; seq: number; sender_id: string; recipient_id: string; kind: "PRESET" | "CUSTOM"; preset_key: string | null; sent_at: Date }>>`
      INSERT INTO messages (conversation_id, seq, sender_id, recipient_id, kind, preset_key, sent_at)
      VALUES (${conversationId}::uuid, ${conversation.last_seq}, ${senderId}::uuid, ${recipientId}::uuid, ${input.kind}::message_kind, ${presetKey}, ${now})
      RETURNING id, conversation_id, seq, sender_id, recipient_id, kind, preset_key, sent_at
    `;
    if (!message) throw new SendError("UNAVAILABLE");

    if (body !== null) {
      await tx.$executeRaw`INSERT INTO message_contents (message_id, body) VALUES (${message.id}::uuid, ${body})`;
    }

    let unlockReason: SentMessage["unlockReason"] = null;
    if (recipient.gender === "FEMALE") unlockReason = "NOT_REQUIRED";
    else if (recipientHasPlan) unlockReason = "ACTIVE_PLAN_AT_ARRIVAL";
    if (unlockReason !== null) {
      await tx.$executeRaw`
        INSERT INTO message_unlocks (message_id, recipient_id, unlocked_at, reason)
        VALUES (${message.id}::uuid, ${recipientId}::uuid, ${now}, ${unlockReason}::unlock_reason)
      `;
    }

    return {
      messageId: message.id,
      conversationId: message.conversation_id,
      recipientId: message.recipient_id,
      seq: message.seq,
      sentAt: message.sent_at,
      unlockReason,
    };
  });
}
