import "server-only";

import type { PrismaClient } from "../../prisma/generated/client";
import type { PlanCode } from "../../prisma/generated/enums";
import { computeEntitlementWindow } from "./catalogue";

export type ActivePlan = {
  planCode: PlanCode;
  startsAt: Date;
  endsAt: Date;
};

export type GrantedPlanEntitlement = ActivePlan & {
  id: string;
  paymentId: string;
};

export type EntitlementErrorCode =
  | "PAYMENT_NOT_FOUND"
  | "PAYMENT_NOT_SUCCEEDED"
  | "PAYMENT_USER_MISMATCH"
  | "PLAN_MISMATCH";

export class EntitlementError extends Error {
  readonly code: EntitlementErrorCode;

  constructor(code: EntitlementErrorCode) {
    super(code);
    this.name = "EntitlementError";
    this.code = code;
  }
}

export async function getActivePlan(db: Pick<PrismaClient, "planEntitlement">, userId: string, now: Date): Promise<ActivePlan | null> {
  return db.planEntitlement.findFirst({
    where: {
      userId,
      startsAt: { lte: now },
      endsAt: { gt: now },
    },
    orderBy: { endsAt: "desc" },
    select: { planCode: true, startsAt: true, endsAt: true },
  });
}

export async function hasActivePlan(db: Pick<PrismaClient, "planEntitlement">, userId: string, now: Date): Promise<boolean> {
  return (await getActivePlan(db, userId, now)) !== null;
}

function entitlementResult(row: {
  id: string;
  paymentId: string;
  planCode: PlanCode;
  startsAt: Date;
  endsAt: Date;
}): GrantedPlanEntitlement {
  return {
    id: row.id,
    paymentId: row.paymentId,
    planCode: row.planCode,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
  };
}

export async function grantPlanEntitlement(
  db: PrismaClient,
  { userId, paymentId, planCode, confirmedAt }: {
    userId: string;
    paymentId: string;
    planCode: PlanCode;
    confirmedAt: Date;
  },
): Promise<GrantedPlanEntitlement> {
  return db.$transaction(async (tx) => {
    const lockedUsers = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE
    `;
    if (lockedUsers.length === 0) {
      throw new EntitlementError("PAYMENT_USER_MISMATCH");
    }

    const existingEntitlement = await tx.planEntitlement.findUnique({
      where: { paymentId },
      select: { id: true, paymentId: true, userId: true, planCode: true, startsAt: true, endsAt: true },
    });
    if (existingEntitlement) {
      if (existingEntitlement.userId !== userId) throw new EntitlementError("PAYMENT_USER_MISMATCH");
      return entitlementResult(existingEntitlement);
    }

    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      select: { userId: true, status: true, planCode: true },
    });
    if (!payment) throw new EntitlementError("PAYMENT_NOT_FOUND");
    if (payment.userId !== userId) throw new EntitlementError("PAYMENT_USER_MISMATCH");
    if (payment.status !== "SUCCEEDED") throw new EntitlementError("PAYMENT_NOT_SUCCEEDED");
    if (payment.planCode !== planCode) throw new EntitlementError("PLAN_MISMATCH");

    const latestEntitlement = await tx.planEntitlement.findFirst({
      where: { userId },
      orderBy: { endsAt: "desc" },
      select: { endsAt: true },
    });
    const window = computeEntitlementWindow({
      planCode,
      confirmedAt,
      latestExistingEndsAt: latestEntitlement?.endsAt ?? null,
    });
    const entitlement = await tx.planEntitlement.create({
      data: { userId, paymentId, planCode, startsAt: window.startsAt, endsAt: window.endsAt },
      select: { id: true, paymentId: true, planCode: true, startsAt: true, endsAt: true },
    });
    return entitlementResult(entitlement);
  });
}
