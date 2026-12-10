import type { PlanCode } from "../../prisma/generated/enums";

export const PLAN_CODES = ["SPARK", "CONNECT", "PLUS"] as const satisfies readonly PlanCode[];

export type PlanDefinition = Readonly<{
  code: PlanCode;
  name: string;
  priceUgx: number;
  durationMs: number;
}>;

const DAY_MS = 24 * 60 * 60 * 1000;

export const PLAN_CATALOGUE: Readonly<Record<PlanCode, PlanDefinition>> = Object.freeze({
  SPARK: Object.freeze({ code: "SPARK", name: "Spark Plan", priceUgx: 5_000, durationMs: DAY_MS }),
  CONNECT: Object.freeze({ code: "CONNECT", name: "Connect Plan", priceUgx: 15_000, durationMs: 7 * DAY_MS }),
  PLUS: Object.freeze({ code: "PLUS", name: "Plus Plan", priceUgx: 30_000, durationMs: 30 * DAY_MS }),
});

export const FREE_PLAN = Object.freeze({ name: "Eluda Free", priceUgx: 0 });

export function isPlanCode(value: unknown): value is PlanCode {
  return typeof value === "string" && (PLAN_CODES as readonly string[]).includes(value);
}

export function getPlan(code: PlanCode): PlanDefinition {
  return PLAN_CATALOGUE[code];
}

export function computeEntitlementWindow({
  planCode,
  confirmedAt,
  latestExistingEndsAt,
}: {
  planCode: PlanCode;
  confirmedAt: Date;
  latestExistingEndsAt: Date | null;
}): { startsAt: Date; endsAt: Date } {
  const startsAtMs = Math.max(confirmedAt.getTime(), latestExistingEndsAt?.getTime() ?? Number.NEGATIVE_INFINITY);
  const startsAt = new Date(startsAtMs);
  const endsAt = new Date(startsAtMs + getPlan(planCode).durationMs);
  return { startsAt, endsAt };
}
