import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createBlock, createConversation, createProfile, createUser } from "../helpers/factories";
import { closeTestPool, getTestPool, hasTestDatabase, truncateAllTables } from "../helpers/test-db";
import { createTestPrisma } from "../helpers/test-prisma";
import { ConversationError, getOrCreateConversation, getParticipantConversation, isBlockedEitherWay } from "../../lib/messaging/conversations";

vi.mock("server-only", () => ({}));

describe.skipIf(!hasTestDatabase())("Conversation integration", () => {
  let db: ReturnType<typeof createTestPrisma>;

  beforeAll(() => { db = createTestPrisma(); });
  beforeEach(async () => { await truncateAllTables(); });
  afterAll(async () => {
    if (db) await db.$disconnect();
    await closeTestPool();
  });

  async function published(gender: "MALE" | "FEMALE", options: { availability?: "AVAILABLE" | "BUSY" | "HIDDEN"; displayName?: string } = {}) {
    const user = await createUser({ gender, displayName: options.displayName });
    await createProfile(user.id, { published: true, availability: gender === "FEMALE" ? options.availability ?? "AVAILABLE" : null });
    return user;
  }

  async function rawError(promise: Promise<unknown>) {
    const error = await promise.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConversationError);
    return error as ConversationError;
  }

  it("creates one ordered conversation and returns it from either side", async () => {
    const man = await published("MALE");
    const woman = await published("FEMALE");
    const first = await getOrCreateConversation(db, { initiatorId: man.id, targetId: woman.id });
    expect(first.created).toBe(true);
    const stored = await db.conversation.findUniqueOrThrow({ where: { id: first.conversationId } });
    expect(stored.userAId.localeCompare(stored.userBId)).toBeLessThan(0);
    await expect(getOrCreateConversation(db, { initiatorId: woman.id, targetId: man.id }))
      .resolves.toEqual({ conversationId: first.conversationId, created: false });
    expect(await db.conversation.count()).toBe(1);
  });

  it("allows a woman to start with a man", async () => {
    const woman = await published("FEMALE");
    const man = await published("MALE");
    await expect(getOrCreateConversation(db, { initiatorId: woman.id, targetId: man.id })).resolves.toMatchObject({ created: true });
  });

  it.each([["MALE", "MALE"], ["FEMALE", "FEMALE"]] as const)("rejects same gender %s/%s", async (genderA, genderB) => {
    const initiator = await published(genderA);
    const target = await published(genderB);
    const error = await rawError(getOrCreateConversation(db, { initiatorId: initiator.id, targetId: target.id }));
    expect(error).toMatchObject({ code: "TARGET_UNAVAILABLE", reason: "SAME_GENDER", message: "This person is not available." });
    expect(error.message).not.toContain(target.display_name);
    expect(await db.conversation.count()).toBe(0);
  });

  it("rejects self conversations", async () => {
    const user = await published("MALE");
    expect(await rawError(getOrCreateConversation(db, { initiatorId: user.id, targetId: user.id }))).toMatchObject({ code: "SELF" });
  });

  it("requires the starter profile to exist and be published", async () => {
    const starter = await createUser({ gender: "MALE" });
    const target = await published("FEMALE");
    await createProfile(starter.id);
    expect(await rawError(getOrCreateConversation(db, { initiatorId: starter.id, targetId: target.id }))).toMatchObject({ code: "INITIATOR_NOT_PUBLISHED" });
    await getTestPool().query("DELETE FROM profiles WHERE user_id = $1", [starter.id]);
    expect(await rawError(getOrCreateConversation(db, { initiatorId: starter.id, targetId: target.id }))).toMatchObject({ code: "INITIATOR_NOT_PUBLISHED" });
  });

  it("requires a published target; allows hidden women to start, preserves existing open chats, and allows BUSY women", async () => {
    const man = await published("MALE");
    const unpublished = await createUser({ gender: "FEMALE" });
    await createProfile(unpublished.id);
    const unpublishedError = await rawError(getOrCreateConversation(db, { initiatorId: man.id, targetId: unpublished.id }));
    expect(unpublishedError).toMatchObject({ reason: "TARGET_NOT_PUBLISHED", message: "This person is not available." });
    expect(unpublishedError.message).not.toContain(unpublished.display_name);
    const hidden = await published("FEMALE", { availability: "HIDDEN" });
    const hiddenError = await rawError(getOrCreateConversation(db, { initiatorId: man.id, targetId: hidden.id }));
    expect(hiddenError).toMatchObject({ reason: "TARGET_HIDDEN", message: "This person is not available." });
    expect(hiddenError.message).not.toContain(hidden.display_name);
    expect((await getOrCreateConversation(db, { initiatorId: hidden.id, targetId: man.id })).created).toBe(true);
    const available = await published("FEMALE");
    const existing = await getOrCreateConversation(db, { initiatorId: man.id, targetId: available.id });
    await getTestPool().query("UPDATE profiles SET availability = 'HIDDEN', published_at = NULL WHERE user_id = $1", [available.id]);
    await expect(getOrCreateConversation(db, { initiatorId: man.id, targetId: available.id })).resolves.toEqual({ conversationId: existing.conversationId, created: false });
    const busy = await published("FEMALE", { availability: "BUSY" });
    expect((await getOrCreateConversation(db, { initiatorId: man.id, targetId: busy.id })).created).toBe(true);
  });

  it("rejects blocks in both directions for new and existing conversations", async () => {
    for (const direction of [false, true]) {
      await truncateAllTables();
      const man = await published("MALE");
      const woman = await published("FEMALE");
      if (direction) await createConversation(man.id, woman.id);
      await createBlock(direction ? woman.id : man.id, direction ? man.id : woman.id);
      expect(await isBlockedEitherWay(db, man.id, woman.id)).toBe(true);
      const error = await rawError(getOrCreateConversation(db, { initiatorId: man.id, targetId: woman.id }));
      expect(error).toMatchObject({ reason: "BLOCKED", message: "This person is not available." });
      expect(error.message).not.toContain(woman.display_name);
    }
    const [man, woman] = await Promise.all([published("MALE"), published("FEMALE")]);
    expect(await isBlockedEitherWay(db, man.id, woman.id)).toBe(false);
  });

  it("rejects missing and deleted users with fixed public errors", async () => {
    const man = await published("MALE", { displayName: "Private Target Name" });
    const missingId = "00000000-0000-0000-0000-000000000001";
    const missing = await rawError(getOrCreateConversation(db, { initiatorId: man.id, targetId: missingId }));
    expect(missing).toMatchObject({ reason: "TARGET_MISSING", message: "This person is not available." });
    const deleted = await published("FEMALE", { displayName: "Private Target Name" });
    await getTestPool().query("UPDATE users SET deleted_at = now() WHERE id = $1", [deleted.id]);
    const deletedError = await rawError(getOrCreateConversation(db, { initiatorId: man.id, targetId: deleted.id }));
    expect(deletedError).toMatchObject({ reason: "TARGET_DELETED", message: "This person is not available." });
    const deletedInitiator = await published("MALE");
    await getTestPool().query("UPDATE users SET deleted_at = now() WHERE id = $1", [deletedInitiator.id]);
    expect(await rawError(getOrCreateConversation(db, { initiatorId: deletedInitiator.id, targetId: deleted.id }))).toMatchObject({ code: "INITIATOR_UNAVAILABLE" });
  });

  it("keeps closed conversations closed and preserves one public message for target failures", async () => {
    const man = await published("MALE", { displayName: "Target Name" });
    const woman = await published("FEMALE", { displayName: "Target Name" });
    const closed = await createConversation(man.id, woman.id);
    await getTestPool().query("UPDATE conversations SET status = 'CLOSED' WHERE id = $1", [closed.id]);
    const error = await rawError(getOrCreateConversation(db, { initiatorId: man.id, targetId: woman.id }));
    expect(error).toMatchObject({ reason: "CONVERSATION_CLOSED", message: "This person is not available." });
    expect(error.message).not.toContain("Target Name");
    expect(await db.conversation.count()).toBe(1);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: closed.id } })).status).toBe("CLOSED");
  });

  it("inserts one row under concurrent creation", async () => {
    const man = await published("MALE");
    const woman = await published("FEMALE");
    const results = await Promise.all(Array.from({ length: 8 }, (_, index) => getOrCreateConversation(db,
      index % 2 ? { initiatorId: woman.id, targetId: man.id } : { initiatorId: man.id, targetId: woman.id })));
    expect(results.filter(({ created }) => created)).toHaveLength(1);
    expect(new Set(results.map(({ conversationId }) => conversationId)).size).toBe(1);
    expect(await db.conversation.count()).toBe(1);
  });

  it("returns participant data only for live participants and validates conversation UUIDs before querying", async () => {
    const man = await published("MALE");
    const woman = await published("FEMALE");
    const stranger = await published("MALE");
    const conversation = await createConversation(man.id, woman.id);
    expect(await getParticipantConversation(db, { conversationId: conversation.id, userId: man.id })).toMatchObject({ otherUserId: woman.id });
    expect(await getParticipantConversation(db, { conversationId: conversation.id, userId: woman.id })).toMatchObject({ otherUserId: man.id });
    expect(await getParticipantConversation(db, { conversationId: conversation.id, userId: stranger.id })).toBeNull();
    expect(await getParticipantConversation(db, { conversationId: "00000000-0000-0000-0000-000000000001", userId: man.id })).toBeNull();
    await expect(getParticipantConversation(db, { conversationId: "not-a-uuid", userId: man.id })).resolves.toBeNull();
    await getTestPool().query("UPDATE users SET deleted_at = now() WHERE id = $1", [woman.id]);
    expect(await getParticipantConversation(db, { conversationId: conversation.id, userId: man.id })).toBeNull();
    expect(await getParticipantConversation(db, { conversationId: conversation.id, userId: woman.id })).toBeNull();
  });
});
