import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { PLAN_CATALOGUE, PLAN_CODES, FREE_PLAN, computeEntitlementWindow, getPlan, isPlanCode } from "../lib/plans/catalogue";
import { getActivePlan, hasActivePlan } from "../lib/plans/entitlement";

afterEach(() => vi.clearAllMocks());

const dayMs = 24 * 60 * 60 * 1000;

describe("Plan catalogue", () => {
  it("exports the approved codes and catalogue values", () => {
    expect(PLAN_CODES).toEqual(["SPARK", "CONNECT", "PLUS"]);
    expect(PLAN_CATALOGUE).toEqual({
      SPARK: { code: "SPARK", name: "Spark Plan", priceUgx: 5_000, durationMs: dayMs },
      CONNECT: { code: "CONNECT", name: "Connect Plan", priceUgx: 15_000, durationMs: 7 * dayMs },
      PLUS: { code: "PLUS", name: "Plus Plan", priceUgx: 30_000, durationMs: 30 * dayMs },
    });
    expect(getPlan("CONNECT")).toEqual(PLAN_CATALOGUE.CONNECT);
    expect(Object.isFrozen(PLAN_CATALOGUE)).toBe(true);
    expect(Object.values(PLAN_CATALOGUE).every(Object.isFrozen)).toBe(true);
  });

  it("keeps Eluda Free outside the Plan catalogue and uses approved names", () => {
    expect(FREE_PLAN).toEqual({ name: "Eluda Free", priceUgx: 0 });
    expect(isPlanCode(FREE_PLAN.name)).toBe(false);
    const exportedStrings = [
      ...PLAN_CODES,
      FREE_PLAN.name,
      ...Object.values(PLAN_CATALOGUE).flatMap(({ code, name }) => [code, name]),
    ];
    expect(exportedStrings.some((value) => /pass|vip/i.test(value))).toBe(false);
  });

  it("accepts only the three Plan codes", () => {
    expect(isPlanCode("SPARK")).toBe(true);
    expect(isPlanCode("CONNECT")).toBe(true);
    expect(isPlanCode("PLUS")).toBe(true);
    for (const invalid of ["FREE", "VIP", "", null, 3]) expect(isPlanCode(invalid)).toBe(false);
  });
});

describe("computeEntitlementWindow", () => {
  const confirmedAt = new Date("2026-01-10T12:00:00.123Z");

  it("starts at confirmation when there is no existing Plan", () => {
    const window = computeEntitlementWindow({ planCode: "SPARK", confirmedAt, latestExistingEndsAt: null });
    expect(window.startsAt).toEqual(confirmedAt);
    expect(window.endsAt.getTime() - window.startsAt.getTime()).toBe(dayMs);
  });

  it("starts at confirmation when the latest Plan ended in the past", () => {
    const window = computeEntitlementWindow({
      planCode: "SPARK",
      confirmedAt,
      latestExistingEndsAt: new Date(confirmedAt.getTime() - 1),
    });
    expect(window.startsAt).toEqual(confirmedAt);
  });

  it("stacks at the future end time exactly", () => {
    const latestExistingEndsAt = new Date(confirmedAt.getTime() + 12_345);
    const window = computeEntitlementWindow({ planCode: "SPARK", confirmedAt, latestExistingEndsAt });
    expect(window.startsAt.getTime()).toBe(latestExistingEndsAt.getTime());
    expect(window.endsAt.getTime() - window.startsAt.getTime()).toBe(dayMs);
  });

  it.each([
    ["SPARK", dayMs],
    ["CONNECT", 7 * dayMs],
    ["PLUS", 30 * dayMs],
  ] as const)("uses the exact %s duration", (planCode, durationMs) => {
    const window = computeEntitlementWindow({ planCode, confirmedAt, latestExistingEndsAt: null });
    expect(window.endsAt.getTime() - window.startsAt.getTime()).toBe(durationMs);
  });

  it("does not mutate its input dates", () => {
    const confirmedInput = new Date(confirmedAt);
    const existingInput = new Date(confirmedAt.getTime() + 1);
    const confirmedTime = confirmedInput.getTime();
    const existingTime = existingInput.getTime();
    computeEntitlementWindow({ planCode: "CONNECT", confirmedAt: confirmedInput, latestExistingEndsAt: existingInput });
    expect(confirmedInput.getTime()).toBe(confirmedTime);
    expect(existingInput.getTime()).toBe(existingTime);
  });
});

describe("active Plan reads", () => {
  it("reads from the database on each call using the supplied current time", async () => {
    const findFirst = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ planCode: "PLUS" });
    const db = { planEntitlement: { findFirst } };
    expect(await getActivePlan(db as never, "user-id", new Date())).toBeNull();
    expect(await hasActivePlan(db as never, "user-id", new Date())).toBe(true);
    expect(findFirst).toHaveBeenCalledTimes(2);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: "user-id", startsAt: { lte: expect.any(Date) }, endsAt: { gt: expect.any(Date) } }),
      orderBy: { endsAt: "desc" },
    }));
  });
});

describe("Plan source safeguards", () => {
  it("contains no cache directive or unapproved Plan label", () => {
    const directory = path.join(process.cwd(), "lib", "plans");
    const files = readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
    const contents = files.map((file) => readFileSync(path.join(directory, file), "utf8"));
    expect(contents.join("\n").toLowerCase()).not.toContain("use cache");
    expect(contents.join("\n")).not.toMatch(/\b(?:Pass|VIP)\b/i);
  });
});
