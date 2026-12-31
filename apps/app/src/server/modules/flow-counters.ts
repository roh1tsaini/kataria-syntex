/**
 * Per-firm counter helpers backed by `operation_sequences`.
 * Reserved counters (`LOT`, `JWBOX`, `DCBOX`) never restart (financial year "");
 * document series (`ORDER` and challan type ids) keep both the continuous and
 * financial-year rows moving so toggling the 1 April restart never reuses a number.
 * Always call write helpers inside a transaction after locking the company row.
 */
import { readOperationNumber } from "@kataria-syntex/shared/challan-core";
import { financialYearKey } from "@kataria-syntex/shared/print-format";
import { and, eq, sql } from "drizzle-orm";
import { operationSequences } from "../db/schema";
import type { Db, Transaction } from "../lib/db";
import { RegisterError } from "./operation-register-rules";

export const MAX_SEQUENCE = 2_147_483_647;
export const ORDER_COUNTER = "ORDER";

/** The counter key for a document date: one per Indian financial year when restarting. */
export const counterYear = (reset: boolean, date: string) =>
  reset ? financialYearKey(date) : "";

/** Reads the next value of a series counter for one financial-year key ("" when continuous). */
export async function readSeriesCounter(
  db: Db,
  company: string,
  series: string,
  financialYear: string,
  lock = false,
): Promise<number> {
  const query = db
    .select({ next: operationSequences.nextNumber })
    .from(operationSequences)
    .where(
      and(
        eq(operationSequences.scope, company),
        eq(operationSequences.series, series),
        eq(operationSequences.financialYear, financialYear),
      ),
    )
    .limit(1);
  const [row] = await (lock ? query.for("update") : query);
  return row?.next ?? 1;
}

/**
 * Sets both the continuous ("") and active financial-year counters together,
 * so turning yearly restart on or off carries on from the same number.
 */
export async function setSeriesCounters(
  tx: Transaction,
  company: string,
  series: string,
  year: string,
  nextNumber: number,
): Promise<void> {
  await tx
    .insert(operationSequences)
    .values(
      ["", year].map((financialYear) => ({
        scope: company,
        series,
        financialYear,
        nextNumber,
      })),
    )
    .onDuplicateKeyUpdate({ set: { nextNumber } });
}

/**
 * Advances both the continuous ("") and document-year counters using GREATEST,
 * so a later change of the yearly restart never reuses a number.
 */
export async function advanceSeriesCounters(
  tx: Transaction,
  company: string,
  series: string,
  date: string,
  nextNumber: number,
): Promise<void> {
  const years = [
    ...new Set([counterYear(true, date), counterYear(false, date)]),
  ];
  await tx
    .insert(operationSequences)
    .values(
      years.map((financialYear) => ({
        scope: company,
        series,
        financialYear,
        nextNumber,
      })),
    )
    .onDuplicateKeyUpdate({
      set: {
        nextNumber: sql`greatest(${operationSequences.nextNumber}, ${nextNumber})`,
      },
    });
}

/**
 * The highest running number already used in the given prefix/suffix format.
 * When yearly restart is on, only documents from `year` count.
 */
export function highestFormattedNumber(
  rows: Iterable<{ number: string | null; date: string }>,
  settings: { prefix: string; suffix: string; resetOnFinancialYear: boolean },
  year: string,
): number {
  let highest = 0;
  for (const row of rows) {
    if (settings.resetOnFinancialYear && financialYearKey(row.date) !== year)
      continue;
    const value = readOperationNumber(
      row.number ?? "",
      settings.prefix,
      settings.suffix,
    );
    if (value !== null && value > highest) highest = value;
  }
  return highest;
}

/** Reads the next value of a reserved counter without advancing it. */
export async function peekReservedCounter(
  db: Db,
  company: string,
  series: string,
  lock = false,
): Promise<number> {
  return readSeriesCounter(db, company, series, "", lock);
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
