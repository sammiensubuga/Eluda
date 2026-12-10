import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanCode } from "../../prisma/generated/enums";
import { EntitlementError, getActivePlan, grantPlanEntitlement, hasActivePlan } from "../../lib/plans/entitlement";
import { createEntitlement, createPayment, createUser } from "../helpers/factories";
import { closeTestPool, hasTestDatabase, truncateAllTables } from "../helpers/test-db";
import { createTestPrisma } from "../helpers/test-prisma";

const DAY_MS = 24 * 60 * 60 * 1000;

vi.mock("server-only", () => ({}));

describe.skipIf(!hasTestDatabase())("Plan entitlement integration", () => {
  let db: ReturnType<typeof createTestPrisma>;

  beforeAll(() => {
    db = createTestPrisma();
  });

  beforeEach(async () => {
    await truncateAllTables();
  });

  afterAll(async () => {
    if (db) await db.$disconnect();
    await closeTestPool();
  });

  it("applies the active boundaries, future starts, latest Plan and user isolation", async () => {
    const owner = await createUser({ gender: "FEMALE" });
    const now = new Date("2026-01-10T12:00:00.000Z");
    expect(await getActivePlan(db, owner.id, now)).toBeNull();

    await createEntitlement(owner.id, { startsAt: now, endsAt: new Date(now.getTime() + 1) });
    expect(await getActivePlan(db, owner.id, now)).toMatchObject({ planCode: "SPARK", startsAt: now });
    expect(await hasActivePlan(db, owner.id, now)).toBe(true);

    await truncateAllTables();
    const boundaryOwner = await createUser({ gender: "FEMALE" });
    await createEntitlement(boundaryOwner.id, {
      startsAt: new Date(now.getTime() - DAY_MS),
      endsAt: now,
    });
    expect(await getActivePlan(db, boundaryOwner.id, now)).toBeNull();
    expect(await hasActivePlan(db, boundaryOwner.id, now)).toBe(false);

    await truncateAllTables();
    const expiredOwner = await createUser({ gender: "FEMALE" });
    await createEntitlement(expiredOwner.id, {
      startsAt: new Date(now.getTime() - 2 * DAY_MS),
      endsAt: new Date(now.getTime() - DAY_MS),
    });
    expect(await getActivePlan(db, expiredOwner.id, now)).toBeNull();

    await truncateAllTables();
    const futureOwner = await createUser({ gender: "FEMALE" });
    const futureStart = new Date(now.getTime() + DAY_MS);
    await createEntitlement(futureOwner.id, { startsAt: futureStart, endsAt: new Date(futureStart.getTime() + DAY_MS) });
    expect(await getActivePlan(db, futureOwner.id, now)).toBeNull();
    expect(await getActivePlan(db, futureOwner.id, futureStart)).not.toBeNull();

    await truncateAllTables();
    const target = await createUser({ gender: "FEMALE" });
    const unrelated = await createUser({ gender: "MALE" });
    await createEntitlement(target.id, {
      planCode: "SPARK",
      startsAt: new Date(now.getTime() - 3 * DAY_MS),
      endsAt: new Date(now.getTime() - DAY_MS),
    });
    await createEntitlement(target.id, {
      planCode: "PLUS",
      startsAt: new Date(now.getTime() - DAY_MS),
      endsAt: new Date(now.getTime() + DAY_MS),
    });
    await createEntitlement(unrelated.id, {
      planCode: "CONNECT",
      startsAt: now,
      endsAt: new Date(now.getTime() + DAY_MS),
    });
    expect(await getActivePlan(db, target.id, now)).toMatchObject({ planCode: "PLUS" });
    expect(await getActivePlan(db, "00000000-0000-0000-0000-000000000001", now)).toBeNull();
  });

  it.each([
    ["SPARK", DAY_MS],
    ["CONNECT", 7 * DAY_MS],
    ["PLUS", 30 * DAY_MS],
  ] as const)("grants %s for its exact duration", async (planCode, durationMs) => {
    const user = await createUser({ gender: "FEMALE" });
    const payment = await createPayment(user.id, { planCode });
    const confirmedAt = new Date("2026-01-10T12:00:00.123Z");
    const granted = await grantPlanEntitlement(db, { userId: user.id, paymentId: payment.id, planCode, confirmedAt });
    expect(granted.startsAt).toEqual(confirmedAt);
    expect(granted.endsAt.getTime() - granted.startsAt.getTime()).toBe(durationMs);
  });

  it("stacks grants at the latest end and starts anew after all Plans expire", async () => {
    const user = await createUser({ gender: "FEMALE" });
    const confirmedAt = new Date("2026-01-10T12:00:00.000Z");
    const firstPayment = await createPayment(user.id, { planCode: "SPARK" });
    const first = await grantPlanEntitlement(db, { userId: user.id, paymentId: firstPayment.id, planCode: "SPARK", confirmedAt });
    const secondPayment = await createPayment(user.id, { planCode: "CONNECT" });
    const second = await grantPlanEntitlement(db, { userId: user.id, paymentId: secondPayment.id, planCode: "CONNECT", confirmedAt });
    expect(second.startsAt).toEqual(first.endsAt);

    const expiredPayment = await createPayment(user.id, { planCode: "PLUS" });
    const laterConfirmation = new Date(second.endsAt.getTime() + 1);
    const expiredHistoryGrant = await grantPlanEntitlement(db, {
      userId: user.id, paymentId: expiredPayment.id, planCode: "PLUS", confirmedAt: laterConfirmation,
    });
    expect(expiredHistoryGrant.startsAt).toEqual(laterConfirmation);
  });

  it("replays a payment idempotently without creating another entitlement", async () => {
    const user = await createUser({ gender: "FEMALE" });
    const payment = await createPayment(user.id, { planCode: "SPARK" });
    const args = { userId: user.id, paymentId: payment.id, planCode: "SPARK" as const, confirmedAt: new Date() };
    const first = await grantPlanEntitlement(db, args);
    const replay = await grantPlanEntitlement(db, { ...args, confirmedAt: new Date(args.confirmedAt.getTime() + DAY_MS) });
    expect(replay.id).toBe(first.id);
    expect(await db.planEntitlement.count({ where: { paymentId: payment.id } })).toBe(1);
  });

  it("rejects replaying an entitlement payment as another user", async () => {
    const owner = await createUser({ gender: "FEMALE" });
    const other = await createUser({ gender: "MALE" });
    const payment = await createPayment(owner.id, { planCode: "SPARK" });
    const confirmedAt = new Date("2026-01-10T12:00:00.000Z");
    const ownerEntitlement = await grantPlanEntitlement(db, {
      userId: owner.id, paymentId: payment.id, planCode: "SPARK", confirmedAt,
    });

    const replayError = await grantPlanEntitlement(db, {
      userId: other.id, paymentId: payment.id, planCode: "SPARK", confirmedAt,
    }).catch((error: unknown) => error);
    expect(replayError).toBeInstanceOf(EntitlementError);
    expect(replayError).toMatchObject({ code: "PAYMENT_USER_MISMATCH" });
    expect(replayError).not.toMatchObject(ownerEntitlement);
    expect(await db.planEntitlement.count({ where: { paymentId: payment.id } })).toBe(1);
  });

  it("rejects a grant for a user that does not exist", async () => {
    const error = await grantPlanEntitlement(db, {
      userId: "00000000-0000-0000-0000-000000000001",
      paymentId: "00000000-0000-0000-0000-000000000002",
      planCode: "SPARK",
      confirmedAt: new Date("2026-01-10T12:00:00.000Z"),
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EntitlementError);
    expect(error).toMatchObject({ code: "PAYMENT_USER_MISMATCH" });
  });

  it("rejects missing, mismatched, pending, wrong-plan and unowned payments", async () => {
    const user = await createUser({ gender: "FEMALE" });
    const other = await createUser({ gender: "MALE" });
    const confirmedAt = new Date();
    const rejected = (paymentId: string, planCode: PlanCode, userId = user.id) =>
      grantPlanEntitlement(db, { userId, paymentId, planCode, confirmedAt });

    const expectError = async (promise: Promise<unknown>, code: string) => {
      const error = await promise.catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(EntitlementError);
      expect(error).toMatchObject({ code });
    };
    await expectError(rejected("00000000-0000-0000-0000-000000000001", "SPARK"), "PAYMENT_NOT_FOUND");
    const otherPayment = await createPayment(other.id, { planCode: "SPARK" });
    await expectError(rejected(otherPayment.id, "SPARK"), "PAYMENT_USER_MISMATCH");
    const pending = await createPayment(user.id, { planCode: "SPARK", status: "PENDING" });
    await expectError(rejected(pending.id, "SPARK"), "PAYMENT_NOT_SUCCEEDED");
    const wrongPlan = await createPayment(user.id, { planCode: "CONNECT" });
    await expectError(rejected(wrongPlan.id, "SPARK"), "PLAN_MISMATCH");
    const unowned = await createPayment(null, { planCode: "SPARK" });
    await expectError(rejected(unowned.id, "SPARK"), "PAYMENT_USER_MISMATCH");
  });

  it("serializes concurrent grants for one user into contiguous windows", async () => {
    const user = await createUser({ gender: "FEMALE" });
    const confirmedAt = new Date("2026-01-10T12:00:00.000Z");
    const payments = await Promise.all(Array.from({ length: 5 }, () => createPayment(user.id, { planCode: "SPARK" })));
    const grants = await Promise.all(payments.map((payment) => grantPlanEntitlement(db, {
      userId: user.id, paymentId: payment.id, planCode: "SPARK", confirmedAt,
    })));
    const sorted = grants.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    expect(sorted[0].startsAt).toEqual(confirmedAt);
    for (let index = 1; index < sorted.length; index += 1) {
      expect(sorted[index].startsAt).toEqual(sorted[index - 1].endsAt);
    }
  });

  it("grants for different users independently", async () => {
    const [firstUser, secondUser] = await Promise.all([
      createUser({ gender: "FEMALE" }),
      createUser({ gender: "MALE" }),
    ]);
    const [firstPayment, secondPayment] = await Promise.all([
      createPayment(firstUser.id, { planCode: "SPARK" }),
      createPayment(secondUser.id, { planCode: "PLUS" }),
    ]);
    const [first, second] = await Promise.all([
      grantPlanEntitlement(db, { userId: firstUser.id, paymentId: firstPayment.id, planCode: "SPARK", confirmedAt: new Date("2026-01-10T12:00:00Z") }),
      grantPlanEntitlement(db, { userId: secondUser.id, paymentId: secondPayment.id, planCode: "PLUS", confirmedAt: new Date("2026-02-10T12:00:00Z") }),
    ]);
    expect(first.startsAt).toEqual(new Date("2026-01-10T12:00:00Z"));
    expect(second.startsAt).toEqual(new Date("2026-02-10T12:00:00Z"));
  });
});
