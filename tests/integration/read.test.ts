import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getConversationThread, ReadError } from "../../lib/messaging/read";
import { resolvePresetText } from "../../lib/messaging/presets";
import { sendMessage } from "../../lib/messaging/send";
import { createBlock, createConversation, createEntitlement, createMessage, createProfile, createUser } from "../helpers/factories";
import { closeTestPool, getTestPool, hasTestDatabase, truncateAllTables } from "../helpers/test-db";
import { createTestPrisma } from "../helpers/test-prisma";

vi.mock("server-only", () => ({}));

const NOW = new Date("2026-12-10T12:00:00.000Z");
const T0 = new Date("2026-12-10T10:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

describe.skipIf(!hasTestDatabase())("Message thread read integration", () => {
  let db: ReturnType<typeof createTestPrisma>;

  beforeAll(() => { db = createTestPrisma(); });
  beforeEach(async () => { await truncateAllTables(); });
  afterAll(async () => {
    if (db) await db.$disconnect();
    await closeTestPool();
  });

  async function pair() {
    const man = await createUser({ gender: "MALE", displayName: "Private Man" });
    const woman = await createUser({ gender: "FEMALE", displayName: "Private Woman" });
    await createProfile(man.id);
    await createProfile(woman.id);
    const conversation = await createConversation(man.id, woman.id);
    return { man, woman, conversation };
  }

  async function message(conversationId: string, senderId: string, recipientId: string, options: {
    kind?: "PRESET" | "CUSTOM"; presetKey?: string | null; body?: string; unlock?: "NOT_REQUIRED" | "ACTIVE_PLAN_AT_ARRIVAL" | "PLAN_ACTIVATION";
  } = {}) {
    const row = await createMessage({
      conversationId, senderId, recipientId, kind: options.kind ?? "CUSTOM", presetKey: options.presetKey,
      body: options.body, unlock: options.unlock,
    });
    return row as { id: string; seq: number };
  }

  it("returns each participant's own messages and unlocked received presets as readable", async () => {
    const { man, woman, conversation } = await pair();
    const preset = await sendMessage(db, { senderId: man.id, conversationId: conversation.id, kind: "PRESET", presetKey: "ANY_01", now: NOW });
    const custom = await sendMessage(db, { senderId: woman.id, conversationId: conversation.id, kind: "CUSTOM", body: "Her own message", now: NOW });

    const manThread = await getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, now: NOW });
    const hisOwn = manThread?.messages.find(({ id }) => id === preset.messageId);
    expect(hisOwn).toMatchObject({ id: preset.messageId, seq: 1, mine: true, locked: false, kind: "PRESET", text: resolvePresetText("ANY_01") });
    const herMessageForMan = manThread?.messages.find(({ id }) => id === custom.messageId);
    expect(herMessageForMan).toMatchObject({ id: custom.messageId, seq: 2, mine: false, locked: true });

    const womanThread = await getConversationThread(db, { viewerId: woman.id, conversationId: conversation.id, now: NOW });
    expect(womanThread?.messages.find(({ id }) => id === preset.messageId))
      .toMatchObject({ id: preset.messageId, seq: 1, mine: false, locked: false, kind: "PRESET", text: resolvePresetText("ANY_01") });
    expect(womanThread?.messages.find(({ id }) => id === custom.messageId))
      .toMatchObject({ id: custom.messageId, seq: 2, mine: true, locked: false, kind: "CUSTOM", text: "Her own message" });
  });

  it("returns exactly the five-key locked shape with no message content or sender name", async () => {
    const { man, woman, conversation } = await pair();
    const body = "Private locked body 98124";
    const custom = await sendMessage(db, { senderId: woman.id, conversationId: conversation.id, kind: "CUSTOM", body, now: NOW });
    const thread = await getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, now: NOW });
    const locked = thread?.messages.find(({ id }) => id === custom.messageId);
    expect(locked).toBeDefined();
    expect(Object.keys(locked!).sort()).toEqual(["id", "locked", "mine", "seq", "sentAt"].sort());
    expect(locked).toMatchObject({ mine: false, locked: true });
    const serialized = JSON.stringify(thread);
    expect(serialized).not.toContain(body);
    expect(serialized).not.toContain(woman.display_name);
    expect(JSON.stringify(locked)).not.toMatch(/"(kind|presetKey|preset_key|body|text)"/);
  });

  it("keeps a synthetic locked preset's key and resolved text out of the result", async () => {
    const { man, woman, conversation } = await pair();
    const key = "ANY_02";
    const synthetic = await message(conversation.id, woman.id, man.id, { kind: "PRESET", presetKey: key });
    const thread = await getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, now: NOW });
    const locked = thread?.messages.find(({ id }) => id === synthetic.id);
    expect(locked).toMatchObject({ id: synthetic.id, seq: 1, mine: false, locked: true });
    expect(JSON.stringify(locked)).not.toContain(key);
    expect(JSON.stringify(locked)).not.toContain(resolvePresetText(key));
  });

  it("makes PLAN_ACTIVATION unlocks readable and preserves them after expiry", async () => {
    const { man, woman, conversation } = await pair();
    await createEntitlement(man.id, { startsAt: new Date(NOW.getTime() - DAY), endsAt: new Date(NOW.getTime() + DAY) });
    const unlocked = await message(conversation.id, woman.id, man.id, { body: "Backlog message" });
    const locked = await message(conversation.id, woman.id, man.id, { body: "New locked message" });
    await getTestPool().query(
      "INSERT INTO message_unlocks (message_id, recipient_id, unlocked_at, reason) VALUES ($1, $2, $3, 'PLAN_ACTIVATION')",
      [unlocked.id, man.id, NOW],
    );

    const afterExpiry = new Date(NOW.getTime() + 2 * DAY);
    const thread = await getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, now: afterExpiry });
    expect(thread?.messages.find(({ id }) => id === unlocked.id))
      .toMatchObject({ id: unlocked.id, mine: false, locked: false, kind: "CUSTOM", text: "Backlog message" });
    expect(thread?.messages.find(({ id }) => id === locked.id)).toMatchObject({ id: locked.id, mine: false, locked: true });
    expect(thread?.planEndsAt).toBeNull();
  });

  it("reads a woman's new message immediately for a male recipient with an active Plan", async () => {
    const { man, woman, conversation } = await pair();
    await createEntitlement(man.id, { startsAt: new Date(NOW.getTime() - DAY), endsAt: new Date(NOW.getTime() + DAY) });
    const sent = await sendMessage(db, { senderId: woman.id, conversationId: conversation.id, kind: "CUSTOM", body: "Plan unlocked on arrival", now: NOW });
    const thread = await getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, now: NOW });
    expect(thread?.messages.find(({ id }) => id === sent.messageId))
      .toMatchObject({ id: sent.messageId, mine: false, locked: false, kind: "CUSTOM", text: "Plan unlocked on arrival" });
  });

  it("returns null for every unavailable conversation case", async () => {
    const { man, woman, conversation } = await pair();
    const stranger = await createUser({ gender: "FEMALE" });
    const missing = "00000000-0000-0000-0000-000000000001";
    const nullResults: Array<Promise<unknown>> = [
      getConversationThread(db, { viewerId: stranger.id, conversationId: conversation.id }),
      getConversationThread(db, { viewerId: man.id, conversationId: missing }),
      getConversationThread(db, { viewerId: man.id, conversationId: "not-a-uuid" }),
      getConversationThread(db, { viewerId: 42, conversationId: conversation.id } as never),
      getConversationThread(db, { viewerId: man.id, conversationId: 42 } as never),
    ];
    await getTestPool().query("UPDATE conversations SET status = 'CLOSED' WHERE id = $1", [conversation.id]);
    nullResults.push(getConversationThread(db, { viewerId: man.id, conversationId: conversation.id }));
    await getTestPool().query("UPDATE conversations SET status = 'OPEN' WHERE id = $1", [conversation.id]);

    await createBlock(man.id, woman.id);
    nullResults.push(getConversationThread(db, { viewerId: man.id, conversationId: conversation.id }));
    await getTestPool().query("DELETE FROM blocks WHERE blocker_id = $1", [man.id]);
    await createBlock(woman.id, man.id);
    nullResults.push(getConversationThread(db, { viewerId: man.id, conversationId: conversation.id }));
    await getTestPool().query("DELETE FROM blocks WHERE blocker_id = $1", [woman.id]);

    await getTestPool().query("UPDATE users SET deleted_at = now() WHERE id = $1", [man.id]);
    nullResults.push(getConversationThread(db, { viewerId: man.id, conversationId: conversation.id }));
    await getTestPool().query("UPDATE users SET deleted_at = NULL WHERE id = $1", [man.id]);
    await getTestPool().query("UPDATE users SET deleted_at = now() WHERE id = $1", [woman.id]);
    nullResults.push(getConversationThread(db, { viewerId: man.id, conversationId: conversation.id }));

    const results = await Promise.all(nullResults);
    expect(results.every((result) => result === null)).toBe(true);
  });

  it("pages latest and ascending messages, clamps limits, and rejects invalid cursors", async () => {
    const { man, woman, conversation } = await pair();
    for (let index = 0; index < 120; index += 1) {
      await message(conversation.id, woman.id, man.id, { body: `Message ${index + 1}` });
    }
    const latest = await getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, now: NOW });
    expect(latest?.messages.map(({ seq }) => seq)).toEqual(Array.from({ length: 50 }, (_, index) => index + 71));
    expect(latest).toMatchObject({ hasMore: true, lastSeq: 120 });
    const afterHundred = await getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, afterSeq: 100, now: NOW });
    expect(afterHundred?.messages.map(({ seq }) => seq)).toEqual(Array.from({ length: 20 }, (_, index) => index + 101));
    expect(afterHundred?.hasMore).toBe(false);
    const firstTen = await getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, afterSeq: 0, limit: 10, now: NOW });
    expect(firstTen?.messages.map(({ seq }) => seq)).toEqual(Array.from({ length: 10 }, (_, index) => index + 1));
    expect(firstTen?.hasMore).toBe(true);
    const clamped = await getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, limit: 500, now: NOW });
    expect(clamped?.messages).toHaveLength(100);
    for (const limit of [0, -3, Number.NaN, 2.5]) {
      const defaulted = await getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, limit, now: NOW });
      expect(defaulted?.messages).toHaveLength(50);
      expect(defaulted?.messages[0]?.seq).toBe(71);
    }
    for (const afterSeq of [-1, 1.5, Number.NaN]) {
      await expect(getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, afterSeq, now: NOW }))
        .rejects.toMatchObject({ code: "INVALID_INPUT", message: "That request could not be processed." });
    }
  });

  it("includes newly unlocked messages in the catch-up window without returning other rows", async () => {
    const { man, woman, conversation } = await pair();
    const first = await message(conversation.id, woman.id, man.id, { body: "Locked one" });
    const second = await message(conversation.id, woman.id, man.id, { body: "Unlocked two" });
    const third = await message(conversation.id, woman.id, man.id, { body: "Locked three" });
    await getTestPool().query("UPDATE messages SET sent_at = $2 WHERE id = $1", [first.id, T0]);
    await getTestPool().query("UPDATE messages SET sent_at = $2 WHERE id = $1", [second.id, T0]);
    await getTestPool().query("UPDATE messages SET sent_at = $2 WHERE id = $1", [third.id, T0]);
    await getTestPool().query(
      "INSERT INTO message_unlocks (message_id, recipient_id, unlocked_at, reason) VALUES ($1, $2, $3, 'PLAN_ACTIVATION')",
      [second.id, man.id, new Date(T0.getTime() + 60 * 60 * 1000)],
    );

    const noCatchUp = await getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, afterSeq: 3, now: NOW });
    expect(noCatchUp?.messages).toEqual([]);
    const caughtUp = await getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, afterSeq: 3, unlockedSince: T0, now: NOW });
    expect(caughtUp?.messages).toHaveLength(1);
    expect(caughtUp?.messages[0]).toMatchObject({ id: second.id, seq: 2, locked: false, text: "Unlocked two" });
    const tooLate = await getConversationThread(db, {
      viewerId: man.id, conversationId: conversation.id, afterSeq: 3,
      unlockedSince: new Date(T0.getTime() + 2 * 60 * 60 * 1000), now: NOW,
    });
    expect(tooLate?.messages).toEqual([]);
    await expect(getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, unlockedSince: new Date(Number.NaN), now: NOW }))
      .rejects.toBeInstanceOf(ReadError);
  });

  it("returns planEndsAt only for a male viewer with an active Plan", async () => {
    const { man, woman, conversation } = await pair();
    const endsAt = new Date(NOW.getTime() + DAY);
    await createEntitlement(man.id, { startsAt: new Date(NOW.getTime() - DAY), endsAt });
    expect((await getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, now: NOW }))?.planEndsAt).toEqual(endsAt);
    expect((await getConversationThread(db, { viewerId: woman.id, conversationId: conversation.id, now: NOW }))?.planEndsAt).toBeNull();
    const anotherMan = await createUser({ gender: "MALE" });
    const otherConversation = await createConversation(anotherMan.id, woman.id);
    expect((await getConversationThread(db, { viewerId: anotherMan.id, conversationId: otherConversation.id, now: NOW }))?.planEndsAt).toBeNull();
  });

  it("uses a fixed fallback for an unknown but unlocked preset key", async () => {
    const { man, woman, conversation } = await pair();
    const synthetic = await message(conversation.id, woman.id, man.id, { kind: "PRESET", presetKey: "ZZZ_99", unlock: "NOT_REQUIRED" });
    const thread = await getConversationThread(db, { viewerId: man.id, conversationId: conversation.id, now: NOW });
    expect(thread?.messages.find(({ id }) => id === synthetic.id))
      .toMatchObject({ id: synthetic.id, mine: false, locked: false, kind: "PRESET", text: "This icebreaker is no longer available." });
  });
});
