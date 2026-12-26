/**
 * Per-firm monotonic counter helpers for reserved numbering counters
 * (`LOT`, `JWBOX`, `DCBOX`) in `operation_sequences` (financial year "").
 * Always call inside a transaction after locking the company row.
 */
import { and, eq, sql } from "drizzle-orm";
import { operationSequences } from "../db/schema";
import type { Db, Transaction } from "../lib/db";
import { RegisterError } from "./operation-register-rules";

const MAX_SEQUENCE = 2_147_483_647;

/** Reads the next value of a reserved counter without advancing it. */
export async function peekReservedCounter(
  db: Db,
  company: string,
  series: string,
  lock = false,
): Promise<number> {
  const query = db
    .select({ next: operationSequences.nextNumber })
    .from(operationSequences)
    .where(
      and(
        eq(operationSequences.scope, company),
        eq(operationSequences.series, series),
        eq(operationSequences.financialYear, ""),
      ),
    )
    .limit(1);
  const [row] = await (lock ? query.for("update") : query);
  return row?.next ?? 1;
}

/** Allocates `count` consecutive values from a reserved counter under row lock. */
export async function takeReservedCounter(
  tx: Transaction,
  company: string,
  series: string,
  count = 1,
): Promise<number> {
  await tx
    .insert(operationSequences)
    .values({ scope: company, series, financialYear: "", nextNumber: 1 })
    .onDuplicateKeyUpdate({ set: { scope: company } });
  const predicate = and(
    eq(operationSequences.scope, company),
    eq(operationSequences.series, series),
    eq(operationSequences.financialYear, ""),
  );
  const [row] = await tx
    .select({ next: operationSequences.nextNumber })
    .from(operationSequences)
    .where(predicate)
    .for("update");
  if (!row || row.next + count > MAX_SEQUENCE) {
    throw new RegisterError("operation_number_unavailable");
  }
  await tx
    .update(operationSequences)
    .set({ nextNumber: row.next + count })
    .where(predicate);
  return row.next;
}

/**
 * If a typed value is a positive whole number at or above the current next
 * number, moves the counter past it.
 */
export async function bumpReservedCounterPast(
  tx: Transaction,
  company: string,
  series: string,
  typedValue: string,
): Promise<void> {
  const trimmed = typedValue.trim();
  if (!/^\d+$/.test(trimmed)) return;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed >= MAX_SEQUENCE) {
    return;
  }
  const nextNumber = parsed + 1;
  await tx
    .insert(operationSequences)
    .values({ scope: company, series, financialYear: "", nextNumber })
    .onDuplicateKeyUpdate({
      set: {
        nextNumber: sql`greatest(${operationSequences.nextNumber}, ${nextNumber})`,
      },
    });
}
