import {
  and,
  eq,
  gt,
  isNotNull,
  isNull,
  lte,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import { batches } from "./schema";
import { rawStockEvidence } from "./raw-stock-evidence";
import type { Db } from "../lib/db";

function rawStockCheckAlias(name: string) {
  return alias(rawStockEvidence, name);
}

/** One alias of the evidence table, as `alias` types it for any name. */
type RawStockCheckTable = ReturnType<typeof rawStockCheckAlias>;

/**
 * The latest retained physical check for the batches in this query: the
 * anti-join keeps the newest revision, and the unique revision index makes
 * that at most one row. A check newer than the batch revision still joins; the
 * predicates below report it as supplied but invalid, exactly as the shared
 * resolver does.
 */
function latestRawStockCheck(
  db: Db,
  check: RawStockCheckTable,
  olderCheck: RawStockCheckTable,
) {
  return and(
    eq(check.batchId, batches.id),
    eq(check.kind, "physical_check"),
    notExists(
      db
        .select({ id: olderCheck.id })
        .from(olderCheck)
        .where(
          and(
            eq(olderCheck.batchId, check.batchId),
            eq(olderCheck.kind, "physical_check"),
            gt(olderCheck.stockRevision, check.stockRevision),
          ),
        ),
    ),
  );
}

/**
 * The stock figures both SQL predicates compare, in whole grams, the unit the
 * shared resolver uses. Test weights and receipts stop at three decimals, so
 * `Math.round(kg * 1000)` in the resolver and MySQL `round(kg * 1000)` agree.
 */
function rawStockCheckSql(check: RawStockCheckTable) {
  const receiptGrams = sql`round(${batches.kg} * 1000)`;
  const allocatedGrams = sql`round(${batches.allocatedKg} * 1000)`;
  const checkRemainingGrams = sql`round(cast(json_unquote(json_extract(${check.evidence}, '$.remainingKg')) as decimal(20, 3)) * 1000)`;
  const checkAllocatedGrams = sql`round(cast(json_unquote(json_extract(${check.evidence}, '$.allocatedKgAtCheck')) as decimal(20, 3)) * 1000)`;
  return {
    receiptGrams,
    allocatedGrams,
    checkRemainingGrams,
    checkAllocatedGrams,
    allocationDelta: sql`(${allocatedGrams} - ${checkAllocatedGrams})`,
    paperBalance: sql`(${receiptGrams} - ${allocatedGrams})`,
  };
}

/**
 * SQL twin of the shared resolver's `requiresCheck`: a check newer than the
 * receipt revision is supplied but invalid; a negative allocation always needs
 * a check; a current check needs one when the allocation moved past it or a
 * review flag outran the check revision; without a check, a review flag or a
 * negative paper balance needs one. Every branch is guarded so the expression
 * only reads a joined check's columns when that check exists.
 */
function rawStockRequiresCheck(
  check: RawStockCheckTable,
  figures: ReturnType<typeof rawStockCheckSql>,
) {
  const { allocatedGrams, checkRemainingGrams, allocationDelta, paperBalance } =
    figures;
  return or(
    gt(check.stockRevision, batches.stockRevision),
    sql`${allocatedGrams} < 0`,
    and(
      lte(check.stockRevision, batches.stockRevision),
      or(
        sql`${allocationDelta} < 0`,
        sql`${allocationDelta} > ${checkRemainingGrams}`,
        and(
          ne(batches.quantityReviewRequired, 0),
          ne(check.stockRevision, batches.stockRevision),
        ),
      ),
    ),
    and(
      isNull(check.id),
      or(
        ne(batches.quantityReviewRequired, 0),
        and(isNotNull(batches.kg), sql`${paperBalance} < 0`),
      ),
    ),
  );
}

/**
 * SQL twin of "a job send may use this batch": nothing was moved out, no check
 * is required, and the resolved available weight is not zero (an unknown
 * weight counts). With a current enough check that means the check remainder
 * is not fully consumed; without one it means the paper balance is positive or
 * the receipt weight is unknown. The expression is a strict boolean so a
 * `LIMIT 1` probe answers it without reading a row.
 */
function rawStockAvailable(
  check: RawStockCheckTable,
  figures: ReturnType<typeof rawStockCheckSql>,
) {
  const { allocatedGrams, checkRemainingGrams, allocationDelta, paperBalance } =
    figures;
  return and(
    eq(batches.allMaterialMoved, 0),
    or(
      and(
        isNotNull(check.id),
        lte(check.stockRevision, batches.stockRevision),
        sql`${allocatedGrams} >= 0`,
        sql`${allocationDelta} >= 0`,
        sql`${allocationDelta} < ${checkRemainingGrams}`,
        or(
          eq(batches.quantityReviewRequired, 0),
          eq(check.stockRevision, batches.stockRevision),
        ),
      ),
      and(
        isNull(check.id),
        sql`${allocatedGrams} >= 0`,
        eq(batches.quantityReviewRequired, 0),
        or(isNull(batches.kg), sql`${paperBalance} > 0`),
      ),
    ),
  );
}

/**
 * One joined latest-check alias with the shared predicates that read it.
 * Callers join `check` through `latest(db)` and filter with `requiresCheck`
 * (Home's action-needed lane) or `available` (job stock), so both registers
 * compare exactly what the shared resolver compares.
 */
export function rawStockCheck(name: string) {
  const check = rawStockCheckAlias(name);
  const olderCheck = rawStockCheckAlias(`${name}_older`);
  const figures = rawStockCheckSql(check);
  return {
    check,
    figures,
    requiresCheck: rawStockRequiresCheck(check, figures),
    available: rawStockAvailable(check, figures),
    latest: (db: Db) => latestRawStockCheck(db, check, olderCheck),
  };
}
