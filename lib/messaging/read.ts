import "server-only";

import type { PrismaClient } from "../../prisma/generated/client";
import { Prisma } from "../../prisma/generated/client";
import { getActivePlan } from "../plans/entitlement";
import { isBlockedEitherWay } from "./conversations";
import { resolvePresetText } from "./presets";

export class ReadError extends Error {
  readonly code = "INVALID_INPUT" as const;

  constructor() {
    super("That request could not be processed.");
    this.name = "ReadError";
  }
}

export type ThreadMessage =
  | { id: string; seq: number; mine: true; locked: false; sentAt: Date; kind: "PRESET" | "CUSTOM"; text: string }
  | { id: string; seq: number; mine: false; locked: false; sentAt: Date; kind: "PRESET" | "CUSTOM"; text: string }
  | { id: string; seq: number; mine: false; locked: true; sentAt: Date };

export type Thread = {
  conversationId: string;
  otherUserId: string;
  messages: ThreadMessage[];
  hasMore: boolean;
  lastSeq: number;
  planEndsAt: Date | null;
};

export const THREAD_DEFAULT_LIMIT = 50;
export const THREAD_MAX_LIMIT = 100;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

type ConversationRow = { id: string; user_a_id: string; user_b_id: string; last_seq: number };
type MessageRow = {
  id: string;
  seq: number;
  sent_at: Date;
  mine: boolean;
  readable: boolean;
  kind: "PRESET" | "CUSTOM" | null;
  preset_key: string | null;
  body: string | null;
};

export async function getConversationThread(
  db: PrismaClient,
  input: {
    viewerId: string;
    conversationId: string;
    afterSeq?: number;
    limit?: number;
    unlockedSince?: Date;
    now?: Date;
  },
): Promise<Thread | null> {
  if (typeof input.viewerId !== "string" || typeof input.conversationId !== "string") return null;
  const viewerId = input.viewerId.toLowerCase();
  const conversationId = input.conversationId.toLowerCase();
  if (!UUID_PATTERN.test(conversationId)) return null;

  if (input.afterSeq !== undefined && (!Number.isInteger(input.afterSeq) || input.afterSeq < 0)) {
    throw new ReadError();
  }
  if (input.unlockedSince !== undefined
    && (!(input.unlockedSince instanceof Date) || !Number.isFinite(input.unlockedSince.getTime()))) {
    throw new ReadError();
  }

  const limit = input.limit === undefined || !Number.isFinite(input.limit) || !Number.isInteger(input.limit) || input.limit < 1
    ? THREAD_DEFAULT_LIMIT
    : Math.min(input.limit, THREAD_MAX_LIMIT);

  const [conversation] = await db.$queryRaw<ConversationRow[]>`
    SELECT id, user_a_id, user_b_id, last_seq
    FROM conversations
    WHERE id = ${conversationId}::uuid
      AND status = 'OPEN'
      AND (user_a_id = ${viewerId}::uuid OR user_b_id = ${viewerId}::uuid)
  `;
  if (!conversation) return null;

  const otherUserId = conversation.user_a_id === viewerId ? conversation.user_b_id : conversation.user_a_id;
  const users = await db.user.findMany({
    where: { id: { in: [viewerId, otherUserId] } },
    select: { id: true, gender: true, deletedAt: true },
  });
  const viewer = users.find((user) => user.id === viewerId);
  const other = users.find((user) => user.id === otherUserId);
  if (!viewer || !other || viewer.deletedAt || other.deletedAt) return null;
  if (await isBlockedEitherWay(db, viewerId, otherUserId)) return null;

  const window = input.afterSeq === undefined
    ? Prisma.empty
    : input.unlockedSince === undefined
      ? Prisma.sql`AND m.seq > ${input.afterSeq}`
      : Prisma.sql`AND (m.seq > ${input.afterSeq} OR u.unlocked_at > ${input.unlockedSince})`;
  const order = input.afterSeq === undefined ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  const rows = await db.$queryRaw<MessageRow[]>(Prisma.sql`
    SELECT m.id, m.seq, m.sent_at,
           (m.sender_id = ${viewerId}::uuid) AS mine,
           (m.sender_id = ${viewerId}::uuid OR u.message_id IS NOT NULL) AS readable,
           CASE WHEN (m.sender_id = ${viewerId}::uuid OR u.message_id IS NOT NULL) THEN m.kind::text END AS kind,
           CASE WHEN (m.sender_id = ${viewerId}::uuid OR u.message_id IS NOT NULL) THEN m.preset_key END AS preset_key,
           CASE WHEN (m.sender_id = ${viewerId}::uuid OR u.message_id IS NOT NULL) THEN c.body END AS body
    FROM messages m
    LEFT JOIN message_unlocks u ON u.message_id = m.id AND u.recipient_id = ${viewerId}::uuid
    LEFT JOIN message_contents c ON c.message_id = m.id
    WHERE m.conversation_id = ${conversationId}::uuid ${window}
    ORDER BY m.seq ${order}
    LIMIT ${limit + 1}
  `);

  const hasMore = rows.length > limit;
  const selectedRows = rows.slice(0, limit);
  if (input.afterSeq === undefined) selectedRows.reverse();

  const messages: ThreadMessage[] = selectedRows.map((row) => {
    if (!row.readable || (row.kind !== "PRESET" && row.kind !== "CUSTOM")) {
      return { id: row.id, seq: row.seq, mine: false, locked: true, sentAt: row.sent_at };
    }
    const text = row.kind === "CUSTOM"
      ? row.body ?? ""
      : resolvePresetText(row.preset_key ?? "") ?? "This icebreaker is no longer available.";
    return row.mine
      ? { id: row.id, seq: row.seq, mine: true, locked: false, sentAt: row.sent_at, kind: row.kind, text }
      : { id: row.id, seq: row.seq, mine: false, locked: false, sentAt: row.sent_at, kind: row.kind, text };
  });

  const now = input.now ?? new Date();
  const activePlan = viewer.gender === "MALE" ? await getActivePlan(db, viewerId, now) : null;
  return {
    conversationId: conversation.id,
    otherUserId,
    messages,
    hasMore,
    lastSeq: conversation.last_seq,
    planEndsAt: activePlan?.endsAt ?? null,
  };
}
