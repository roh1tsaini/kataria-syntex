import { and, eq, gt, lt, lte, or, sql } from "drizzle-orm";
import { rateLimits } from "../db/schema";
import { changedRows, type Db } from "./db";

export type StrictBudget = {
  key: string;
  max: number;
  windowMs: number;
};

type StrictBudgetReservation = {
  allowed: boolean;
  reserved: StrictBudget[];
  denied?: StrictBudget;
};

/** Atomic conditional updates enforce each budget across Worker isolates. */
export async function reserveBudgetsStrict(
  d: Db,
  budgets: readonly StrictBudget[],
  at = new Date(),
): Promise<StrictBudgetReservation> {
  if (budgets.length === 0) return { allowed: true, reserved: [] };
  const now = at.getTime();
  const nowIso = at.toISOString();
  const invalidBudget = budgets.find(
    (budget) =>
      !Number.isSafeInteger(budget.max) ||
      budget.max < 1 ||
      !Number.isSafeInteger(budget.windowMs) ||
      budget.windowMs < 1 ||
      budget.key.length > 120,
  );
  if (invalidBudget)
    return { allowed: false, reserved: [], denied: invalidBudget };
  const results = await Promise.allSettled(
    budgets.map(async (budget) => {
      const cutoff = new Date(now - budget.windowMs).toISOString();
      // A no-op duplicate update creates missing keys without overwriting a
      // live window. Its MySQL affected-row count is deliberately ignored.
      await d
        .insert(rateLimits)
        .values({ key: budget.key, count: 0, windowStart: nowIso })
        .onDuplicateKeyUpdate({ set: { key: sql`${rateLimits.key}` } });
      const reset = await d
        .update(rateLimits)
        .set({ count: 1, windowStart: nowIso })
        .where(
          and(
            eq(rateLimits.key, budget.key),
            or(lte(rateLimits.windowStart, cutoff), eq(rateLimits.count, 0)),
          ),
        );
      if (changedRows(reset) === 1) return true;
      const increment = await d
        .update(rateLimits)
        .set({ count: sql`${rateLimits.count} + 1` })
        .where(
          and(
            eq(rateLimits.key, budget.key),
            gt(rateLimits.windowStart, cutoff),
            gt(rateLimits.count, 0),
            lt(rateLimits.count, budget.max),
          ),
        );
      return changedRows(increment) === 1;
    }),
  );
  const reserved = budgets.filter((_, index) => {
    const result = results[index];
    return result.status === "fulfilled" && result.value;
  });
  const failed = results.find((result) => result.status === "rejected");
  if (failed?.status === "rejected") {
    await releaseBudgetsStrict(d, reserved, at).catch(() => undefined);
    throw failed.reason;
  }
  const deniedIndex = results.findIndex(
    (result) => result.status === "fulfilled" && !result.value,
  );
  return {
    allowed: reserved.length === budgets.length,
    reserved,
    denied:
      reserved.length === budgets.length ? undefined : budgets[deniedIndex],
  };
}

/** Release a reservation after work failed before it took effect. */
export async function releaseBudgetsStrict(
  d: Db,
  budgets: readonly StrictBudget[],
  reservedAt: Date,
): Promise<void> {
  const reservedAtIso = reservedAt.toISOString();
  for (const budget of budgets) {
    const cutoff = new Date(
      reservedAt.getTime() - budget.windowMs,
    ).toISOString();
    await d
      .update(rateLimits)
      .set({
        // The next reservation resets a zero count to a new window. Updating
        // only count avoids depending on MySQL assignment evaluation order.
        count: sql`CASE WHEN ${rateLimits.count} > 1 THEN ${rateLimits.count} - 1 ELSE 0 END`,
      })
      .where(
        and(
          eq(rateLimits.key, budget.key),
          lte(rateLimits.windowStart, reservedAtIso),
          gt(rateLimits.windowStart, cutoff),
          gt(rateLimits.count, 0),
        ),
      );
  }
}

/** Strict budgets for expensive auth operations. Storage errors fail closed. */
export async function consumeBudgetsStrict(
  d: Db,
  budgets: readonly StrictBudget[],
): Promise<boolean> {
  const at = new Date();
  const reservation = await reserveBudgetsStrict(d, budgets, at);
  if (!reservation.allowed && reservation.reserved.length > 0)
    await releaseBudgetsStrict(d, reservation.reserved, at);
  return reservation.allowed;
}
