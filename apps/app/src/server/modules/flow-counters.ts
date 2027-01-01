/**
 * Per-firm counter helpers backed by `operation_sequences`.
 * Reserved counters (`LOT`, `JWBOX`, `DCBOX`) never restart (financial year "");
 * document series (`ORDER` and challan type ids) keep both the continuous and
 * financial-year rows moving so toggling the 1 April restart never reuses a number.
 * Always call write helpers inside a transaction after locking the company row.
 */
import { numberAffixes } from "@kataria-syntex/shared/challan-core";
import { financialYearKey } from "@kataria-syntex/shared/print-format";
import { and, eq, inArray, sql, type SQLWrapper } from "drizzle-orm";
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
 * The running number a printed one holds in the given format, 0 when it was
 * printed in another. The database counts in whole characters, so must this.
 */
export function printedNumber(
  printed: SQLWrapper,
  format: { prefix: string; suffix: string },
) {
  const { head, tail } = numberAffixes(format.prefix, format.suffix);
  const headSize = [...head].length;
  const tailSize = [...tail].length;
  const middle = sql`substring(${printed}, ${headSize + 1}, char_length(${printed}) - ${headSize + tailSize})`;
  return sql<number>`case when left(${printed}, ${headSize}) = ${head} and right(${printed}, ${tailSize}) = ${tail} and ${middle} regexp '^[1-9][0-9]{0,8}$' then cast(${middle} as signed) else 0 end`;
}

/** The next value of each reserved counter, 1 until it is first used. */
export async function peekReservedCounters<Series extends string>(
  db: Db,
  company: string,
  series: readonly Series[],
): Promise<Record<Series, number>> {
  const rows = await db
    .select({
      series: operationSequences.series,
      next: operationSequences.nextNumber,
    })
    .from(operationSequences)
    .where(
      and(
        eq(operationSequences.scope, company),
        inArray(operationSequences.series, [...series]),
        eq(operationSequences.financialYear, ""),
      ),
    );
  const next = new Map(rows.map((row) => [row.series, row.next]));
  return Object.fromEntries(
    series.map((name) => [name, next.get(name) ?? 1]),
  ) as Record<Series, number>;
}

/**
 * Settles a whole save's lot or box numbers in one read and one write. A blank
 * takes the next number; a typed whole number moves the count past it.
 */
export async function fillReservedNumbers(
  tx: Transaction,
  company: string,
  series: string,
  typed: readonly string[],
): Promise<string[]> {
  if (!typed.length) return [];
  const start = await readSeriesCounter(tx, company, series, "", true);
  const given = new Set(typed.map((value) => value.trim()));
  let next = start;
  const numbers = typed.map((value) => {
    const text = value.trim();
    if (text) {
      const number = /^\d+$/.test(text) ? Number(text) : 0;
      if (number >= next && number < MAX_SEQUENCE) next = number + 1;
      return text;
    }
    while (given.has(String(next))) next++;
    if (next >= MAX_SEQUENCE)
      throw new RegisterError("operation_number_unavailable");
    return String(next++);
  });
  if (next !== start)
    await tx
      .insert(operationSequences)
      .values({ scope: company, series, financialYear: "", nextNumber: next })
      .onDuplicateKeyUpdate({ set: { nextNumber: next } });
  return numbers;
}
