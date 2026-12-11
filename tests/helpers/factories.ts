import { randomUUID } from "node:crypto";

import type { Availability, Gender, Intent, MessageKind, PaymentStatus, PlanCode, UnlockReason } from "../../prisma/generated/enums";
import { getTestPool } from "./test-db";

export async function createUser({
  gender,
  displayName = "Test User",
  dateOfBirth = "1990-01-01",
}: {
  gender: Gender;
  displayName?: string;
  dateOfBirth?: string;
}) {
  const id = randomUUID();
  const { rows: [user] } = await getTestPool().query(
    `INSERT INTO users (id, gender, display_name, date_of_birth)
     VALUES ($1, $2, $3, $4::date)
     RETURNING id, gender, display_name, date_of_birth`,
    [id, gender, displayName, dateOfBirth],
  );
  return user;
}

export async function createProfile(
  userId: string,
  { intent = "DATING", availability, published = false }: {
    intent?: Intent;
    availability?: Availability | null;
    published?: boolean;
  } = {},
) {
  let profileAvailability = availability;
  if (profileAvailability === undefined) {
    const { rows: [user] } = await getTestPool().query<{ gender: Gender }>("SELECT gender FROM users WHERE id = $1", [userId]);
    profileAvailability = user?.gender === "FEMALE" ? "AVAILABLE" : null;
  }
  const publishedAt = published ? new Date() : null;
  const { rows: [profile] } = await getTestPool().query(
    `INSERT INTO profiles (user_id, intent, availability, published_at)
     VALUES ($1, $2, $3, $4)
     RETURNING user_id, intent, availability, published_at`,
    [userId, intent, profileAvailability, publishedAt],
  );
  return profile;
}

export async function createConversation(userIdA: string, userIdB: string) {
  const [userAId, userBId] = [userIdA, userIdB].sort();
  const { rows: [conversation] } = await getTestPool().query(
    `INSERT INTO conversations (user_a_id, user_b_id)
     VALUES ($1, $2)
     RETURNING id, user_a_id, user_b_id, status, last_seq`,
    [userAId, userBId],
  );
  return conversation;
}

export async function createBlock(blockerId: string, blockedId: string) {
  const { rows: [block] } = await getTestPool().query(
    `INSERT INTO blocks (blocker_id, blocked_id)
     VALUES ($1, $2)
     RETURNING blocker_id, blocked_id`,
    [blockerId, blockedId],
  );
  return block;
}

export async function createPayment(
  userId: string | null,
  { planCode = "SPARK", amountUgx = 5000, status = "SUCCEEDED" }: {
    planCode?: PlanCode;
    amountUgx?: number;
    status?: PaymentStatus;
  } = {},
) {
  const { rows: [payment] } = await getTestPool().query(
    `INSERT INTO payments (user_id, plan_code, amount_ugx, status)
     VALUES ($1, $2, $3, $4)
     RETURNING id, user_id, plan_code, amount_ugx, status`,
    [userId, planCode, amountUgx, status],
  );
  return payment;
}

export async function createEntitlement(
  userId: string,
  { planCode = "SPARK", startsAt, endsAt }: {
    planCode?: PlanCode;
    startsAt: Date;
    endsAt: Date;
  },
) {
  const payment = await createPayment(userId, { planCode });
  const { rows: [entitlement] } = await getTestPool().query(
    `INSERT INTO plan_entitlements (user_id, payment_id, plan_code, starts_at, ends_at)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, user_id, payment_id, plan_code, starts_at, ends_at`,
    [userId, payment.id, planCode, startsAt, endsAt],
  );
  return entitlement;
}

export async function createMessage({
  conversationId,
  senderId,
  recipientId,
  kind = "CUSTOM",
  presetKey,
  body,
  unlock,
}: {
  conversationId: string;
  senderId: string;
  recipientId: string;
  kind?: MessageKind;
  presetKey?: string | null;
  body?: string;
  unlock?: UnlockReason;
}) {
  const client = await getTestPool().connect();
  try {
    await client.query("BEGIN");
    const { rows: [conversation] } = await client.query<{ last_seq: number }>(
      "UPDATE conversations SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq",
      [conversationId],
    );
    if (!conversation) throw new Error("Conversation not found while creating test message");

    const { rows: [message] } = await client.query(
      `INSERT INTO messages (conversation_id, seq, sender_id, recipient_id, kind, preset_key)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, conversation_id, seq, sender_id, recipient_id, kind, preset_key`,
      [conversationId, conversation.last_seq, senderId, recipientId, kind, presetKey ?? null],
    );
    if (body !== undefined) {
      await client.query("INSERT INTO message_contents (message_id, body) VALUES ($1, $2)", [message.id, body]);
    }
    if (unlock !== undefined) {
      await client.query(
        "INSERT INTO message_unlocks (message_id, recipient_id, reason) VALUES ($1, $2, $3)",
        [message.id, recipientId, unlock],
      );
    }
    await client.query("COMMIT");
    return message;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
