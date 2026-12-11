import { and, eq, gt, lt, lte, or, sql } from "drizzle-orm";
import { rateLimits } from "../db/schema";
import { changedRows, type Database } from "./db";

type StrictBudget = {
  key: string;
  max: number;
  windowMs: number;
};

type StrictBudgetReservation = {
  allowed: boolean;
  reserved: StrictBudget[];
};

/**
 * Atomic conditional updates enforce each budget across Worker isolates. The
 * budgets run together, so the typed `Database` keeps a transaction, which
 * cannot stream two HTTP statements at once, out of this helper.
 */
export async function reserveBudgetsStrict(
  d: Database,
  budgets: readonly StrictBudget[],
  at = new Date(),
): Promise<StrictBudgetReservation> {
  if (budgets.length === 0) return { allowed: true, reserved: [] };
  const now = at.getTime();
  const nowIso = at.toISOString();
  const invalidBudget = budgets.some(
    (budget) =>
      !Number.isSafeInteger(budget.max) ||
      budget.max < 1 ||
      !Number.isSafeInteger(budget.windowMs) ||
      budget.windowMs < 1 ||
      budget.key.length > 120,
  );
  if (invalidBudget) return { allowed: false, reserved: [] };
  const results = await Promise.allSettled(
    budgets.map(async (budget) => {
      const cutoff = new Date(now - budget.windowMs).toISOString();
      // A no-op duplicate update creates missing keys without overwriting a
      // live window. Its MySQL affected-row count is deliberately ignored.
      await d
        .insert(rateLimits)
        .values({ key: budget.key, count: 0, windowStart: nowIso })
        .onDuplicateKeyUpdate({ set: { key: sql`${rateLimits.key}` } });
      // One conditional write both restarts a stale window and takes the next
      // token: count one means a restart (an empty or stale window), a live
      // window below the budget takes the next token, a spent window matches
      // nothing and the reservation is refused. MySQL assigns SET columns left
      // to right, so `window_start` reads the count this statement just wrote.
      // The `0` in that test is the safety net if an engine ever assigned right
      // to left: an empty window then restarts instead of taking a token, which
      // can never hand out more tokens than the budget allows.
      const reserved = await d
        .update(rateLimits)
        .set({
          count: sql`case when ${rateLimits.windowStart} > ${cutoff} and ${rateLimits.count} > 0 then ${rateLimits.count} + 1 else 1 end`,
          windowStart: sql`case when ${rateLimits.windowStart} <= ${cutoff} or ${rateLimits.count} in (0, 1) then ${nowIso} else ${rateLimits.windowStart} end`,
        })
        .where(
          and(
            eq(rateLimits.key, budget.key),
            or(
              lte(rateLimits.windowStart, cutoff),
              eq(rateLimits.count, 0),
              lt(rateLimits.count, budget.max),
            ),
          ),
        );
      return changedRows(reserved) === 1;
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
  return {
    allowed: reserved.length === budgets.length,
    reserved,
  };
}

/** Release a reservation after work failed before it took effect. */
async function releaseBudgetsStrict(
  d: Database,
  budgets: readonly StrictBudget[],
  reservedAt: Date,
): Promise<void> {
  const reservedAtIso = reservedAt.toISOString();
  // Each refund is independent and conditional, so they run together.
  await Promise.all(
    budgets.map((budget) => {
      const cutoff = new Date(
        reservedAt.getTime() - budget.windowMs,
      ).toISOString();
      return d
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
    }),
  );
}

/** Strict budgets for expensive auth operations. Storage errors fail closed. */
export async function consumeBudgetsStrict(
  d: Database,
  budgets: readonly StrictBudget[],
): Promise<boolean> {
  const at = new Date();
  const reservation = await reserveBudgetsStrict(d, budgets, at);
  if (!reservation.allowed && reservation.reserved.length > 0)
    await releaseBudgetsStrict(d, reservation.reserved, at);
  return reservation.allowed;
}
