import "server-only";

import type { PrismaClient } from "../../prisma/generated/client";

export type ConversationErrorCode = "SELF" | "INITIATOR_UNAVAILABLE" | "INITIATOR_NOT_PUBLISHED" | "TARGET_UNAVAILABLE";
export type TargetUnavailableReason =
  | "TARGET_MISSING"
  | "TARGET_DELETED"
  | "SAME_GENDER"
  | "BLOCKED"
  | "CONVERSATION_CLOSED"
  | "TARGET_NOT_PUBLISHED"
  | "TARGET_HIDDEN";

const ERROR_MESSAGES: Record<ConversationErrorCode, string> = {
  SELF: "You cannot start a conversation with yourself.",
  INITIATOR_UNAVAILABLE: "Your account cannot start conversations.",
  INITIATOR_NOT_PUBLISHED: "Publish your profile to start conversations.",
  TARGET_UNAVAILABLE: "This person is not available.",
};

export class ConversationError extends Error {
  constructor(readonly code: ConversationErrorCode, readonly reason?: TargetUnavailableReason) {
    super(ERROR_MESSAGES[code]);
    this.name = "ConversationError";
    // reason is for server logs and tests only; it must never be sent to a client.
  }
}

export async function isBlockedEitherWay(db: Pick<PrismaClient, "block">, userIdA: string, userIdB: string): Promise<boolean> {
  const block = await db.block.findFirst({
    where: { OR: [{ blockerId: userIdA, blockedId: userIdB }, { blockerId: userIdB, blockedId: userIdA }] },
    select: { blockerId: true },
  });
  return block !== null;
}

type ExistingConversation = { id: string; status: "OPEN" | "CLOSED" };

function existingResult(conversation: ExistingConversation): { conversationId: string; created: false } {
  if (conversation.status === "CLOSED") throw new ConversationError("TARGET_UNAVAILABLE", "CONVERSATION_CLOSED");
  return { conversationId: conversation.id, created: false };
}

export async function getOrCreateConversation(
  db: PrismaClient,
  { initiatorId, targetId }: { initiatorId: string; targetId: string },
): Promise<{ conversationId: string; created: boolean }> {
  const initiator = initiatorId.toLowerCase();
  const target = targetId.toLowerCase();
  if (initiator === target) throw new ConversationError("SELF");

  const users = await db.user.findMany({
    where: { id: { in: [initiator, target] } },
    select: {
      id: true,
      gender: true,
      deletedAt: true,
      profile: { select: { publishedAt: true, availability: true } },
    },
  });
  const initiatorUser = users.find(({ id }) => id === initiator);
  const targetUser = users.find(({ id }) => id === target);
  if (!initiatorUser || initiatorUser.deletedAt) throw new ConversationError("INITIATOR_UNAVAILABLE");
  if (!targetUser) throw new ConversationError("TARGET_UNAVAILABLE", "TARGET_MISSING");
  if (targetUser.deletedAt) throw new ConversationError("TARGET_UNAVAILABLE", "TARGET_DELETED");
  if (initiatorUser.gender === targetUser.gender) throw new ConversationError("TARGET_UNAVAILABLE", "SAME_GENDER");
  if (await isBlockedEitherWay(db, initiator, target)) throw new ConversationError("TARGET_UNAVAILABLE", "BLOCKED");

  const [a, b] = [initiator, target].sort();
  const existing = await db.conversation.findUnique({
    where: { userAId_userBId: { userAId: a, userBId: b } },
    select: { id: true, status: true },
  });
  if (existing) return existingResult(existing);

  if (!initiatorUser.profile?.publishedAt) throw new ConversationError("INITIATOR_NOT_PUBLISHED");
  if (!targetUser.profile?.publishedAt) throw new ConversationError("TARGET_UNAVAILABLE", "TARGET_NOT_PUBLISHED");
  if (targetUser.gender === "FEMALE" && targetUser.profile.availability === "HIDDEN") {
    throw new ConversationError("TARGET_UNAVAILABLE", "TARGET_HIDDEN");
  }

  const inserted = await db.$queryRaw<Array<{ id: string }>>`
    INSERT INTO conversations (user_a_id, user_b_id)
    VALUES (${a}::uuid, ${b}::uuid)
    ON CONFLICT (user_a_id, user_b_id) DO NOTHING
    RETURNING id
  `;
  if (inserted[0]) return { conversationId: inserted[0].id, created: true };

  const concurrent = await db.conversation.findUnique({
    where: { userAId_userBId: { userAId: a, userBId: b } },
    select: { id: true, status: true },
  });
  return concurrent ? existingResult(concurrent) : (() => { throw new ConversationError("TARGET_UNAVAILABLE", "CONVERSATION_CLOSED"); })();
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export async function getParticipantConversation(
  db: PrismaClient,
  { conversationId, userId }: { conversationId: string; userId: string },
): Promise<{ id: string; status: "OPEN" | "CLOSED"; otherUserId: string; lastSeq: number } | null> {
  if (!UUID_PATTERN.test(conversationId)) return null;
  const conversation = await db.conversation.findUnique({
    where: { id: conversationId },
    select: {
      id: true,
      status: true,
      userAId: true,
      userBId: true,
      lastSeq: true,
      userA: { select: { deletedAt: true } },
      userB: { select: { deletedAt: true } },
    },
  });
  if (!conversation) return null;
  const isA = conversation.userAId === userId;
  const isB = conversation.userBId === userId;
  if ((!isA && !isB) || conversation.userA.deletedAt || conversation.userB.deletedAt) return null;
  return {
    id: conversation.id,
    status: conversation.status,
    otherUserId: isA ? conversation.userBId : conversation.userAId,
    lastSeq: conversation.lastSeq,
  };
}
