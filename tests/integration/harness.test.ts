import { randomUUID } from "node:crypto";

import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "../../prisma/generated/client";
import { createConversation, createUser } from "../helpers/factories";
import {
  closeTestPool,
  getTestDatabaseUrl,
  getTestPool,
  hasTestDatabase,
  truncateAllTables,
} from "../helpers/test-db";

const expectedTables = [
  "users",
  "profiles",
  "profile_photos",
  "conversations",
  "messages",
  "message_contents",
  "message_unlocks",
  "icebreaker_daily_counts",
  "likes",
  "blocks",
  "reports",
  "payments",
  "plan_entitlements",
  "webhook_events",
  "rate_limit_counters",
];

describe.skipIf(!hasTestDatabase())("Postgres integration harness", () => {
  beforeEach(async () => {
    await truncateAllTables();
  });

  afterAll(async () => {
    await closeTestPool();
  });

  it("creates all expected RLS tables without public policies", async () => {
    const { rows: tables } = await getTestPool().query<{ table_name: string; row_security: boolean }>(`
      SELECT c.relname AS table_name, c.relrowsecurity AS row_security
      FROM pg_class AS c
      JOIN pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
      ORDER BY c.relname
    `);
    expect(tables.map(({ table_name }) => table_name)).toEqual([...expectedTables].sort());
    expect(tables.every(({ row_security }) => row_security)).toBe(true);

    const { rows: [policyCount] } = await getTestPool().query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_policies WHERE schemaname = 'public'",
    );
    expect(Number(policyCount.count)).toBe(0);
  });

  it("revokes table grants from anon and authenticated while preserving service_role access", async () => {
    const { rows: [untrustedGrants] } = await getTestPool().query<{ count: string }>(`
      SELECT count(*)::text AS count
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')
    `);
    const { rows: [serviceGrants] } = await getTestPool().query<{ count: string }>(`
      SELECT count(*)::text AS count
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND grantee = 'service_role'
    `);
    expect(Number(untrustedGrants.count)).toBe(0);
    expect(Number(serviceGrants.count)).toBeGreaterThan(0);
  });

  it("enforces the age, participant-order, message-kind and immutable-gender constraints", async () => {
    const underageDate = new Date(Date.now() - 17 * 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await expect(getTestPool().query(
      `INSERT INTO users (id, gender, display_name, date_of_birth) VALUES ($1, 'FEMALE', 'Underage', $2::date)`,
      [randomUUID(), underageDate],
    )).rejects.toMatchObject({ constraint: "users_adult_check" });

    const userA = await createUser({ gender: "FEMALE" });
    const userB = await createUser({ gender: "MALE" });
    const [lowId, highId] = [userA.id, userB.id].sort();
    await expect(getTestPool().query(
      "INSERT INTO conversations (user_a_id, user_b_id) VALUES ($1, $2)",
      [highId, lowId],
    )).rejects.toMatchObject({ constraint: "conversations_participants_ordered_check" });

    const conversation = await createConversation(userA.id, userB.id);
    await expect(getTestPool().query(
      `INSERT INTO messages (conversation_id, seq, sender_id, recipient_id, kind, preset_key)
       VALUES ($1, 1, $2, $3, 'PRESET', NULL)`,
      [conversation.id, userA.id, userB.id],
    )).rejects.toMatchObject({ constraint: "messages_preset_key_check" });
    await expect(getTestPool().query(
      `INSERT INTO messages (conversation_id, seq, sender_id, recipient_id, kind, preset_key)
       VALUES ($1, 1, $2, $3, 'CUSTOM', 'unexpected-key')`,
      [conversation.id, userA.id, userB.id],
    )).rejects.toMatchObject({ constraint: "messages_preset_key_check" });

    await expect(getTestPool().query(
      "UPDATE users SET gender = 'MALE' WHERE id = $1",
      [userA.id],
    )).rejects.toThrow("users.gender cannot be changed after creation");
  });

  it("creates users and conversations with factories and truncates every table", async () => {
    const userA = await createUser({ gender: "FEMALE" });
    const userB = await createUser({ gender: "MALE" });
    const conversation = await createConversation(userA.id, userB.id);
    expect(conversation.id).toBeTruthy();
    expect(conversation.user_a_id).toBeLessThan(conversation.user_b_id);

    await truncateAllTables();
    const countExpression = expectedTables.map((table) => `(SELECT count(*) FROM "${table}")`).join(" + ");
    const { rows: [counts] } = await getTestPool().query<{ count: string }>(`SELECT (${countExpression})::text AS count`);
    expect(Number(counts.count)).toBe(0);
  });

  it("serializes concurrent message sequence allocation on the conversation row", async () => {
    const userA = await createUser({ gender: "FEMALE" });
    const userB = await createUser({ gender: "MALE" });
    const conversation = await createConversation(userA.id, userB.id);

    const sequences = await Promise.all(Array.from({ length: 20 }, async () => {
      const client = await getTestPool().connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT last_seq FROM conversations WHERE id = $1 FOR UPDATE", [conversation.id]);
        const { rows: [updated] } = await client.query<{ last_seq: number }>(
          "UPDATE conversations SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq",
          [conversation.id],
        );
        await client.query("COMMIT");
        return updated.last_seq;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }));
    expect(sequences.sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
  });

  it("creates and reads a user through the generated Prisma client", async () => {
    const connectionString = getTestDatabaseUrl();
    if (!connectionString) throw new Error("TEST_DATABASE_URL was expected for the integration suite");
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    const id = randomUUID();
    try {
      await prisma.user.create({
        data: {
          id,
          gender: "FEMALE",
          displayName: "Prisma smoke test",
          dateOfBirth: new Date("1990-01-01T00:00:00.000Z"),
        },
      });
      const { rows: [user] } = await getTestPool().query("SELECT id, display_name FROM users WHERE id = $1", [id]);
      expect(user).toMatchObject({ id, display_name: "Prisma smoke test" });
    } finally {
      await prisma.$disconnect();
    }
  });
});
