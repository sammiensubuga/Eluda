import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendMessage, SendError } from "../../lib/messaging/send";
import { createBlock, createConversation, createEntitlement, createProfile, createUser } from "../helpers/factories";
import { closeTestPool, getTestPool, hasTestDatabase, truncateAllTables } from "../helpers/test-db";
import { createTestPrisma } from "../helpers/test-prisma";

vi.mock("server-only", () => ({}));

const NOW = new Date("2026-12-10T12:00:00.000Z");
const LATER = new Date("2026-12-10T13:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

describe.skipIf(!hasTestDatabase())("Message sending integration", () => {
  let db: ReturnType<typeof createTestPrisma>;

  beforeAll(() => { db = createTestPrisma(); });
  beforeEach(async () => { await truncateAllTables(); });
  afterAll(async () => {
    if (db) await db.$disconnect();
    await closeTestPool();
  });

  async function conversation(intent: "DATING" | "MARRIAGE" | "FRIENDS" | "MEETUPS" = "DATING") {
    const man = await createUser({ gender: "MALE" });
    const woman = await createUser({ gender: "FEMALE" });
    await createProfile(man.id);
    await createProfile(woman.id, { intent });
    const row = await createConversation(man.id, woman.id);
    return { man, woman, row };
  }

  async function expectSendError(promise: Promise<unknown>, code: string, message?: string) {
    const error = await promise.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SendError);
    expect(error).toMatchObject({ code });
    if (message !== undefined) expect(error).toMatchObject({ message });
    return error as SendError;
  }

  async function preset(senderId: string, conversationId: string, now = NOW, presetKey = "ANY_01") {
    return sendMessage(db, { senderId, conversationId, kind: "PRESET", presetKey, now });
  }

  it("stores presets by key, unlocks female recipients, and returns only the specified fields", async () => {
    const { man, woman, row } = await conversation();
    const first = await preset(man.id, row.id);
    expect(Object.keys(first).sort()).toEqual(["conversationId", "messageId", "recipientId", "sentAt", "seq", "unlockReason"].sort());
    expect(first).toEqual({ ...first, seq: 1, unlockReason: "NOT_REQUIRED", recipientId: woman.id });
    const message = await db.message.findUniqueOrThrow({ where: { id: first.messageId } });
    expect(message).toMatchObject({ conversationId: row.id, seq: 1, senderId: man.id, recipientId: woman.id, kind: "PRESET", presetKey: "ANY_01", sentAt: NOW });
    expect(await db.messageContent.count({ where: { messageId: first.messageId } })).toBe(0);
    expect(await db.messageUnlock.findUnique({ where: { messageId: first.messageId } })).toMatchObject({ recipientId: woman.id, reason: "NOT_REQUIRED", unlockedAt: NOW });
    expect(await db.icebreakerDailyCount.findUnique({ where: { userId_day: { userId: man.id, day: new Date("2026-12-10T00:00:00.000Z") } } }))
      .toMatchObject({ count: 1 });
    const second = await preset(man.id, row.id, NOW, "DAT_01");
    expect(second.seq).toBe(2);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: row.id } })).lastSeq).toBe(await db.message.count());
  });

  it("enforces the 15-per-Kampala-day cap and rolls back the failed sequence", async () => {
    const { man, row } = await conversation();
    for (let index = 0; index < 15; index += 1) await preset(man.id, row.id);
    await expectSendError(preset(man.id, row.id), "DAILY_LIMIT", "You have reached today's limit of 15 icebreakers. Try again tomorrow.");
    expect(await db.message.count()).toBe(15);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: row.id } })).lastSeq).toBe(15);
    expect(await db.icebreakerDailyCount.findUniqueOrThrow({ where: { userId_day: { userId: man.id, day: new Date("2026-12-10T00:00:00.000Z") } } })).toMatchObject({ count: 15 });
    expect((await preset(man.id, row.id, new Date("2026-12-11T00:00:00.000Z"))).seq).toBe(16);

    const edge = await conversation();
    await preset(edge.man.id, edge.row.id, new Date("2026-12-10T20:59:59.000Z"));
    await preset(edge.man.id, edge.row.id, new Date("2026-12-10T21:00:00.000Z"));
    expect(await db.icebreakerDailyCount.findUnique({ where: { userId_day: { userId: edge.man.id, day: new Date("2026-12-10T00:00:00.000Z") } } })).toMatchObject({ count: 1 });
    expect(await db.icebreakerDailyCount.findUnique({ where: { userId_day: { userId: edge.man.id, day: new Date("2026-12-11T00:00:00.000Z") } } })).toMatchObject({ count: 1 });
  });

  it("serializes 25 parallel presets at the daily cap without sequence gaps", async () => {
    const { man, row } = await conversation();
    const results = await Promise.allSettled(Array.from({ length: 25 }, () => preset(man.id, row.id)));
    const sent = results.filter((result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof preset>>> => result.status === "fulfilled").map(({ value }) => value);
    const rejected = results.filter((result) => result.status === "rejected");
    expect(sent).toHaveLength(15);
    expect(rejected).toHaveLength(10);
    for (const result of rejected) expect(result.reason).toMatchObject({ code: "DAILY_LIMIT" });
    expect(sent.map(({ seq }) => seq).sort((a, b) => a - b)).toEqual(Array.from({ length: 15 }, (_, index) => index + 1));
    expect(await db.icebreakerDailyCount.findUniqueOrThrow({ where: { userId_day: { userId: man.id, day: new Date("2026-12-10T00:00:00.000Z") } } })).toMatchObject({ count: 15 });
  });

  it("shares the daily preset cap across three conversations", async () => {
    const man = await createUser({ gender: "MALE" });
    const women = await Promise.all(Array.from({ length: 3 }, async () => {
      const woman = await createUser({ gender: "FEMALE" });
      await createProfile(woman.id);
      return { woman, row: await createConversation(man.id, woman.id) };
    }));
    const outcomes = await Promise.all(women.flatMap(({ row }) => Array.from({ length: 10 }, () =>
      preset(man.id, row.id).then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error })) )));
    expect(outcomes.filter(({ ok }) => ok)).toHaveLength(15);
    expect(outcomes.filter(({ ok }) => !ok)).toHaveLength(15);
    expect(outcomes.filter(({ ok }) => !ok).every((outcome) => !outcome.ok && outcome.error instanceof SendError && outcome.error.code === "DAILY_LIMIT")).toBe(true);
    expect(await db.icebreakerDailyCount.findUniqueOrThrow({ where: { userId_day: { userId: man.id, day: new Date("2026-12-10T00:00:00.000Z") } } })).toMatchObject({ count: 15 });
  });

  it("allocates gap-free sequences for parallel custom messages", async () => {
    const { man, woman, row } = await conversation();
    const results = await Promise.all(Array.from({ length: 20 }, (_, index) => sendMessage(db, {
      senderId: woman.id, conversationId: row.id, kind: "CUSTOM", body: `hello ${index}`, now: NOW,
    })));
    expect(results.map(({ seq }) => seq).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
    expect(new Set(results.map(({ seq }) => seq)).size).toBe(20);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: row.id } })).lastSeq).toBe(20);
    expect(await db.message.count({ where: { senderId: woman.id, recipientId: man.id } })).toBe(20);
  });

  it("writes custom content verbatim after trimming and follows recipient Plan unlock state", async () => {
    const { man, woman, row } = await conversation();
    const ordinary = await sendMessage(db, { senderId: woman.id, conversationId: row.id, kind: "CUSTOM", body: "  +256 700 000000 call me  ", now: NOW });
    expect(await db.messageContent.findUnique({ where: { messageId: ordinary.messageId } })).toEqual({ messageId: ordinary.messageId, body: "+256 700 000000 call me" });
    expect(await db.messageUnlock.findUnique({ where: { messageId: ordinary.messageId } })).toBeNull();
    expect(ordinary.unlockReason).toBeNull();

    await createEntitlement(man.id, { startsAt: new Date(NOW.getTime() - DAY), endsAt: new Date(NOW.getTime() + DAY) });
    const active = await sendMessage(db, { senderId: woman.id, conversationId: row.id, kind: "CUSTOM", body: "with Plan", now: NOW });
    expect(active.unlockReason).toBe("ACTIVE_PLAN_AT_ARRIVAL");
    expect(await db.messageUnlock.findUnique({ where: { messageId: active.messageId } })).toMatchObject({ reason: "ACTIVE_PLAN_AT_ARRIVAL", recipientId: man.id, unlockedAt: NOW });
  });

  it("does not unlock for expired or future recipient Plans", async () => {
    const { man, woman, row } = await conversation();
    await createEntitlement(man.id, { startsAt: new Date(NOW.getTime() - 3 * DAY), endsAt: new Date(NOW.getTime() - DAY) });
    const expired = await sendMessage(db, { senderId: woman.id, conversationId: row.id, kind: "CUSTOM", body: "expired", now: NOW });
    expect(expired.unlockReason).toBeNull();
    await createEntitlement(man.id, { planCode: "CONNECT", startsAt: new Date(NOW.getTime() + DAY), endsAt: new Date(NOW.getTime() + 8 * DAY) });
    const future = await sendMessage(db, { senderId: woman.id, conversationId: row.id, kind: "CUSTOM", body: "future", now: NOW });
    expect(future.unlockReason).toBeNull();
    expect(await db.messageUnlock.count()).toBe(0);
  });

  it("enforces kind and locked-input rules across Plan changes", async () => {
    const { man, woman, row } = await conversation();
    await expectSendError(preset(woman.id, row.id), "KIND_NOT_ALLOWED", "You can't send this type of message.");
    await expectSendError(sendMessage(db, { senderId: man.id, conversationId: row.id, kind: "CUSTOM", body: "before first reply", now: NOW }), "KIND_NOT_ALLOWED", "You can't send this type of message.");
    await createEntitlement(man.id, { startsAt: new Date(NOW.getTime() - DAY), endsAt: new Date(NOW.getTime() + DAY) });
    await expectSendError(preset(man.id, row.id), "KIND_NOT_ALLOWED", "You can't send this type of message.");
    const paidCustom = await sendMessage(db, { senderId: man.id, conversationId: row.id, kind: "CUSTOM", body: "paid", now: NOW });
    expect(paidCustom.unlockReason).toBe("NOT_REQUIRED");
    await createEntitlement(woman.id, { startsAt: new Date(NOW.getTime() - DAY), endsAt: new Date(NOW.getTime() + DAY) });
    const womanReply = await sendMessage(db, { senderId: woman.id, conversationId: row.id, kind: "CUSTOM", body: "reply", now: NOW });
    expect(womanReply.unlockReason).toBe("ACTIVE_PLAN_AT_ARRIVAL");

    const second = await conversation();
    await sendMessage(db, { senderId: second.woman.id, conversationId: second.row.id, kind: "CUSTOM", body: "first", now: NOW });
    await expectSendError(preset(second.man.id, second.row.id), "LOCKED_NO_PLAN", "Eluda can't continue this chat on your current plan. Upgrade your plan to keep going.");
    await expectSendError(sendMessage(db, { senderId: second.man.id, conversationId: second.row.id, kind: "CUSTOM", body: "locked", now: NOW }), "LOCKED_NO_PLAN", "Eluda can't continue this chat on your current plan. Upgrade your plan to keep going.");
    await createEntitlement(second.man.id, { startsAt: new Date(NOW.getTime() - DAY), endsAt: new Date(NOW.getTime() + DAY) });
    const unlocked = await sendMessage(db, { senderId: second.man.id, conversationId: second.row.id, kind: "CUSTOM", body: "plan resumed", now: NOW });
    expect(unlocked.unlockReason).toBe("NOT_REQUIRED");
    await expectSendError(sendMessage(db, { senderId: second.man.id, conversationId: second.row.id, kind: "CUSTOM", body: "expired again", now: new Date(NOW.getTime() + 2 * DAY) }), "LOCKED_NO_PLAN");
  });

  it("validates preset shape, keys and recipient intent without consuming seq or cap", async () => {
    const { man, woman, row } = await conversation();
    const invalids: Array<{ run: () => Promise<unknown>; code: string; message: string }> = [
      { run: () => sendMessage(db, { senderId: man.id, conversationId: row.id, kind: "PRESET", presetKey: "NOT_A_KEY", now: NOW }), code: "INVALID_PRESET", message: "That icebreaker is not available." },
      { run: () => sendMessage(db, { senderId: man.id, conversationId: row.id, kind: "PRESET", presetKey: "MAR_01", now: NOW }), code: "INVALID_PRESET", message: "That icebreaker is not available." },
      { run: () => sendMessage(db, { senderId: man.id, conversationId: row.id, kind: "PRESET", presetKey: "ANY_01", body: "extra", now: NOW }), code: "INVALID_INPUT", message: "That message could not be sent." },
      { run: () => sendMessage(db, { senderId: man.id, conversationId: row.id, kind: "CUSTOM", body: "extra", presetKey: "ANY_01", now: NOW }), code: "INVALID_INPUT", message: "That message could not be sent." },
      { run: () => sendMessage(db, { senderId: man.id, conversationId: row.id, kind: "PRESET", now: NOW }), code: "INVALID_INPUT", message: "That message could not be sent." },
      { run: () => sendMessage(db, { senderId: woman.id, conversationId: row.id, kind: "CUSTOM", now: NOW }), code: "INVALID_INPUT", message: "That message could not be sent." },
    ];
    for (const invalid of invalids) await expectSendError(invalid.run(), invalid.code, invalid.message);
    expect((await preset(man.id, row.id, NOW, "DAT_01")).seq).toBe(1);
    expect((await preset(man.id, row.id, NOW, "ANY_01")).seq).toBe(2);
    expect(await db.icebreakerDailyCount.findUniqueOrThrow({ where: { userId_day: { userId: man.id, day: new Date("2026-12-10T00:00:00.000Z") } } })).toMatchObject({ count: 2 });
  });

  it("rejects malformed runtime inputs before opening a transaction", async () => {
    const { man, woman, row } = await conversation();
    const malformed = [
      sendMessage(db, { senderId: man.id, conversationId: row.id, kind: "OTHER" } as never),
      sendMessage(db, { senderId: man.id, conversationId: row.id, kind: undefined } as never),
      sendMessage(db, { senderId: woman.id, conversationId: row.id, kind: "CUSTOM", body: 123 } as never),
      sendMessage(db, { senderId: man.id, conversationId: row.id, kind: "PRESET", presetKey: 42 } as never),
      sendMessage(db, { senderId: woman.id, conversationId: row.id, kind: "CUSTOM", body: null } as never),
    ];
    for (const attempt of malformed) await expectSendError(attempt, "INVALID_INPUT");
    await expectSendError(sendMessage(db, { senderId: man.id, conversationId: 123, kind: "PRESET", presetKey: "ANY_01" } as never), "UNAVAILABLE");
    expect(await db.message.count()).toBe(0);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: row.id } })).lastSeq).toBe(0);
    expect(await db.icebreakerDailyCount.count()).toBe(0);
  });

  it("validates custom body code points, trims edges and preserves phone numbers", async () => {
    const { man, woman, row } = await conversation();
    for (const body of ["", "  ", "x".repeat(1001)]) {
      await expectSendError(sendMessage(db, { senderId: woman.id, conversationId: row.id, kind: "CUSTOM", body, now: NOW }), "INVALID_BODY", "Write a message between 1 and 1000 characters.");
    }
    const max = await sendMessage(db, { senderId: woman.id, conversationId: row.id, kind: "CUSTOM", body: "x".repeat(1000), now: NOW });
    expect((await db.messageContent.findUniqueOrThrow({ where: { messageId: max.messageId } })).body).toHaveLength(1000);
    const emoji = await sendMessage(db, { senderId: woman.id, conversationId: row.id, kind: "CUSTOM", body: "😀".repeat(600), now: NOW });
    expect(Array.from((await db.messageContent.findUniqueOrThrow({ where: { messageId: emoji.messageId } })).body)).toHaveLength(600);
    const phone = await sendMessage(db, { senderId: woman.id, conversationId: row.id, kind: "CUSTOM", body: "+256 700 000000 call me", now: NOW });
    expect((await db.messageContent.findUniqueOrThrow({ where: { messageId: phone.messageId } })).body).toBe("+256 700 000000 call me");
    expect((await db.conversation.findUniqueOrThrow({ where: { id: row.id } })).lastSeq).toBe(3);
    expect(man.id).not.toBe(woman.id);
  });

  it("uses one unavailable response for invalid, closed, nonparticipant, blocked, deleted and same-gender access", async () => {
    const { man, woman, row } = await conversation();
    const stranger = await createUser({ gender: "FEMALE" });
    await createProfile(stranger.id);
    await expectSendError(sendMessage(db, { senderId: stranger.id, conversationId: row.id, kind: "CUSTOM", body: "x", now: NOW }), "UNAVAILABLE", "This conversation is not available.");
    await expectSendError(sendMessage(db, { senderId: man.id, conversationId: "00000000-0000-0000-0000-000000000001", kind: "PRESET", presetKey: "ANY_01", now: NOW }), "UNAVAILABLE", "This conversation is not available.");
    await expectSendError(sendMessage(db, { senderId: man.id, conversationId: "not-a-uuid", kind: "PRESET", presetKey: "ANY_01", now: NOW }), "UNAVAILABLE", "This conversation is not available.");
    await getTestPool().query("UPDATE conversations SET status = 'CLOSED' WHERE id = $1", [row.id]);
    await expectSendError(preset(man.id, row.id), "UNAVAILABLE", "This conversation is not available.");
    await getTestPool().query("UPDATE conversations SET status = 'OPEN' WHERE id = $1", [row.id]);
    await createBlock(man.id, woman.id);
    await expectSendError(preset(man.id, row.id), "UNAVAILABLE", "This conversation is not available.");
    await getTestPool().query("DELETE FROM blocks WHERE blocker_id = $1", [man.id]);
    await createBlock(woman.id, man.id);
    await expectSendError(preset(man.id, row.id), "UNAVAILABLE", "This conversation is not available.");
    await getTestPool().query("DELETE FROM blocks WHERE blocker_id = $1", [woman.id]);
    await getTestPool().query("UPDATE users SET deleted_at = now() WHERE id = $1", [woman.id]);
    await expectSendError(preset(man.id, row.id), "UNAVAILABLE", "This conversation is not available.");
    expect(await db.message.count()).toBe(0);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: row.id } })).lastSeq).toBe(0);
    expect(await db.icebreakerDailyCount.count()).toBe(0);

    const first = await createUser({ gender: "MALE" });
    const second = await createUser({ gender: "MALE" });
    await createProfile(first.id);
    await createProfile(second.id);
    const sameGender = await createConversation(first.id, second.id);
    await expectSendError(sendMessage(db, { senderId: first.id, conversationId: sameGender.id, kind: "PRESET", presetKey: "ANY_01", now: NOW }), "UNAVAILABLE");
  });

  it("waits for Plan activation before deciding a male recipient's arrival unlock", async () => {
    const { man, woman, row } = await conversation();
    await racesPlanActivation(man.id, woman.id, row.id, false);
  });

  it("does not see a Plan rolled back while waiting for the recipient row lock", async () => {
    const { man, woman, row } = await conversation();
    await racesPlanActivation(man.id, woman.id, row.id, true);
  });

  async function racesPlanActivation(manId: string, womanId: string, conversationId: string, rollback: boolean) {
    const client = await getTestPool().connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [manId]);
      const { rows: [payment] } = await client.query<{ id: string }>(
        `INSERT INTO payments (user_id, plan_code, amount_ugx, status, confirmed_at)
         VALUES ($1, 'SPARK', 5000, 'SUCCEEDED', $2) RETURNING id`, [manId, NOW],
      );
      await client.query(
        `INSERT INTO plan_entitlements (user_id, payment_id, plan_code, starts_at, ends_at)
         VALUES ($1, $2, 'SPARK', $3, $4)`,
        [manId, payment.id, new Date(NOW.getTime() - DAY), new Date(NOW.getTime() + DAY)],
      );

      let settled = false;
      const sending = sendMessage(db, { senderId: womanId, conversationId, kind: "CUSTOM", body: "arrival", now: NOW })
        .finally(() => { settled = true; });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(settled).toBe(false);
      await client.query(rollback ? "ROLLBACK" : "COMMIT");
      const result = await sending;
      expect(result.unlockReason).toBe(rollback ? null : "ACTIVE_PLAN_AT_ARRIVAL");
      const unlock = await db.messageUnlock.findUnique({ where: { messageId: result.messageId } });
      if (rollback) expect(unlock).toBeNull();
      else expect(unlock).toMatchObject({ reason: "ACTIVE_PLAN_AT_ARRIVAL", recipientId: manId });
    } finally {
      client.release();
    }
  }
});
