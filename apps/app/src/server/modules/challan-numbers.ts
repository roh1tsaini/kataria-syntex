/**
 * Which challan numbers are taken. `challan_numbers` holds one indexed row for
 * each numbered challan, deleted ones included until they are removed for good,
 * so no save reads the challans themselves. Call the writers inside the save's
 * transaction, after the firm is locked.
 */
import { and, asc, eq, gte, inArray, ne, or, sql } from "drizzle-orm";
import type { TypedChallanNumber } from "@kataria-syntex/shared/challan";
import {
  firstFreeNumber,
  formatOperationNumber,
  numberAffixes,
  readOperationNumber,
  type ChallanNumberCheck,
  type ChallanNumberHolder,
  type ChallanType,
  type ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import { financialYearKey } from "@kataria-syntex/shared/print-format";
import {
  challanNumbers,
  challanTypes,
  operationRecords,
  operationSequences,
} from "../db/schema";
import type { Database, Db, Transaction } from "../lib/db";
import {
  MAX_SEQUENCE,
  advanceSeriesCounters,
  counterYear,
  readSeriesCounter,
} from "./flow-counters";
import {
  ChallanNumberTakenError,
  RegisterError,
} from "./operation-register-rules";

type TypeRow = typeof challanTypes.$inferSelect;

/** Numbers read at once. Far more than anyone types ahead of the count. */
const BATCH = 500;

/** A restarting type repeats its numbers each year, so only that year counts. */
const inYear = (type: Pick<TypeRow, "resetOnFinancialYear">, date: string) =>
  type.resetOnFinancialYear
    ? eq(challanNumbers.financialYear, financialYearKey(date))
    : undefined;

/** The first number from `from` up that no challan of the type has. */
async function nextFreeNumber(
  db: Db,
  type: TypeRow,
  date: string,
  from: number,
  lock = false,
): Promise<number> {
  let next = from;
  for (;;) {
    const query = db
      .select({ number: challanNumbers.number })
      .from(challanNumbers)
      .where(
        and(
          eq(challanNumbers.companyId, type.companyId),
          eq(challanNumbers.typeId, type.id),
          gte(challanNumbers.number, next),
          inYear(type, date),
        ),
      )
      .orderBy(asc(challanNumbers.number))
      .limit(BATCH);
    const rows = await (lock ? query.for("update") : query);
    next = firstFreeNumber(
      next,
      rows.map((row) => row.number),
    );
    if (rows.length < BATCH || next <= (rows.at(-1)?.number ?? 0)) return next;
  }
}

/**
 * Moves each type's next number past those already typed by hand. One read for
 * all the types together, which finds no row unless someone typed ahead.
 */
export async function skipUsedNumbers(
  db: Database,
  types: readonly TypeRow[],
  date: string,
  counters: ReadonlyMap<string, number>,
): Promise<Map<string, number>> {
  const from = (type: TypeRow) => counters.get(type.id) ?? 1;
  const [first] = types;
  if (!first) return new Map();
  const rows = await db
    .select({ typeId: challanNumbers.typeId, number: challanNumbers.number })
    .from(challanNumbers)
    .where(
      and(
        eq(challanNumbers.companyId, first.companyId),
        or(
          ...types.map((type) =>
            and(
              eq(challanNumbers.typeId, type.id),
              gte(challanNumbers.number, from(type)),
              inYear(type, date),
            ),
          ),
        ),
      ),
    )
    .orderBy(asc(challanNumbers.typeId), asc(challanNumbers.number))
    .limit(BATCH);
  const whole = rows.length < BATCH;
  const entries = await Promise.all(
    types.map(async (type): Promise<[string, number]> => [
      type.id,
      whole
        ? firstFreeNumber(
            from(type),
            rows.flatMap((row) => (row.typeId === type.id ? [row.number] : [])),
          )
        : await nextFreeNumber(db, type, date, from(type)),
    ]),
  );
  return new Map(entries);
}

const recordText = (path: string) =>
  sql<
    string | null
  >`json_unquote(json_extract(${operationRecords.data}, ${sql.raw(`'${path}'`)}))`;

/** Who has a number, leaving out the challan being edited. */
async function numberHolder(
  db: Db,
  type: TypeRow,
  date: string,
  number: number,
  record: string | null,
  lock = false,
): Promise<ChallanNumberHolder | null> {
  const query = db
    .select({
      challanNo: challanNumbers.challanNo,
      party: recordText("$.partyName").as("party"),
      worker: recordText("$.jobWorkerName").as("worker"),
      date: operationRecords.date,
      deletedAt: operationRecords.deletedAt,
    })
    .from(challanNumbers)
    .innerJoin(
      operationRecords,
      eq(operationRecords.id, challanNumbers.recordId),
    )
    .where(
      and(
        eq(challanNumbers.companyId, type.companyId),
        eq(challanNumbers.typeId, type.id),
        eq(challanNumbers.number, number),
        inYear(type, date),
        record ? ne(challanNumbers.recordId, record) : undefined,
      ),
    )
    .limit(1);
  const [row] = await (lock ? query.for("update") : query);
  return row
    ? {
        challanNo: row.challanNo,
        name: row.party ?? row.worker ?? "",
        date: row.date,
        deleted: row.deletedAt !== null,
      }
    : null;
}

/** Answers a number typed in a form. The save checks again. */
export async function checkChallanNumber(
  db: Database,
  company: string,
  typeId: string,
  input: { date: string; number: number; record: string | null },
  allowed: (challanType: ChallanTypeSetting["challanType"]) => boolean,
): Promise<ChallanNumberCheck> {
  const { date, number, record } = input;
  const year = financialYearKey(date);
  const [[type], counters] = await Promise.all([
    db
      .select()
      .from(challanTypes)
      .where(
        and(eq(challanTypes.id, typeId), eq(challanTypes.companyId, company)),
      )
      .limit(1),
    db
      .select({
        year: operationSequences.financialYear,
        next: operationSequences.nextNumber,
      })
      .from(operationSequences)
      .where(
        and(
          eq(operationSequences.scope, company),
          eq(operationSequences.series, typeId),
          inArray(operationSequences.financialYear, ["", year]),
        ),
      ),
  ]);
  if (!type) throw new RegisterError("challan_type_missing");
  if (!allowed(type.challanType as ChallanType))
    throw new RegisterError("not_found", 404);
  const held = counterYear(Boolean(type.resetOnFinancialYear), date);
  const counter = counters.find((row) => row.year === held)?.next ?? 1;
  const [holder, next, after] = await Promise.all([
    numberHolder(db, type, date, number, record),
    nextFreeNumber(db, type, date, counter),
    nextFreeNumber(db, type, date, number + 1),
  ]);
  return { holder, next, after };
}

type NumberedChallan = {
  challanNo: string;
  typeName: string;
  typeId: string;
  date: string;
};

/**
 * Settles the number a challan is saved with: the next free one, the one
 * someone typed, or the one it already had. Writes the number's own row, and
 * throws when another challan has the number.
 */
export async function claimChallanNumber(
  tx: Transaction,
  input: {
    company: string;
    recordId: string;
    typeId: string;
    challanType: ChallanType;
    date: string;
    typed?: TypedChallanNumber;
    previous: NumberedChallan | null;
  },
): Promise<{ typeName: string; challanNo: string }> {
  const { company, recordId, typeId, date, typed, previous } = input;
  const year = financialYearKey(date);
  const sameYear = previous && financialYearKey(previous.date) === year;
  // An edit that leaves the number and its year alone settles nothing new.
  if (sameYear && !typed) return previous;

  const [type] = await tx
    .select()
    .from(challanTypes)
    .where(
      and(eq(challanTypes.id, typeId), eq(challanTypes.companyId, company)),
    )
    .limit(1)
    .for("update");
  // A saved challan keeps its number after its type is deleted.
  if (!type && previous && !typed) {
    await tx
      .update(challanNumbers)
      .set({ financialYear: year })
      .where(eq(challanNumbers.recordId, recordId));
    return previous;
  }
  if (!type) throw new RegisterError("challan_type_missing");
  if (type.challanType !== input.challanType)
    throw new RegisterError("invalid_request", 400);

  const own = previous
    ? readOperationNumber(previous.challanNo, type.prefix, type.suffix)
    : null;
  // A number printed in an earlier format has no number part to change.
  if (previous && typed && own === null)
    throw new RegisterError("invalid_request", 400);

  let number: number;
  if (typed || previous) {
    number = typed?.number ?? own ?? 0;
    const moved = Boolean(type.resetOnFinancialYear) && !sameYear;
    // Zero marks a number in an earlier format, which nothing new can repeat.
    if (number > 0 && (number !== own || moved)) {
      const holder = await numberHolder(tx, type, date, number, recordId, true);
      if (holder) throw new ChallanNumberTakenError(holder);
    }
    if (typed?.continues)
      await advanceSeriesCounters(tx, company, typeId, date, number + 1);
    else if (typed)
      // Typing the very number that is next is the same as leaving it alone.
      await tx
        .update(operationSequences)
        .set({ nextNumber: number + 1 })
        .where(
          and(
            eq(operationSequences.scope, company),
            eq(operationSequences.series, typeId),
            inArray(operationSequences.financialYear, ["", year]),
            eq(operationSequences.nextNumber, number),
          ),
        );
  } else {
    const counter = await readSeriesCounter(
      tx,
      company,
      typeId,
      counterYear(Boolean(type.resetOnFinancialYear), date),
      true,
    );
    number = await nextFreeNumber(tx, type, date, counter, true);
    if (number >= MAX_SEQUENCE)
      throw new RegisterError("operation_number_unavailable");
    // Both counters move, so a later change of the yearly restart never reuses
    // a number.
    await advanceSeriesCounters(tx, company, typeId, date, number + 1);
  }

  const challanNo =
    previous && !typed
      ? previous.challanNo
      : formatOperationNumber(type.prefix, number, type.suffix);
  const row = {
    companyId: company,
    typeId,
    financialYear: year,
    challanNo,
    number,
  };
  await tx
    .insert(challanNumbers)
    .values({ recordId, ...row })
    .onDuplicateKeyUpdate({ set: row });
  return { typeName: previous?.typeName || type.name, challanNo };
}

/** Frees a challan's number: it was removed for good, or has no challan now. */
export function releaseChallanNumbers(db: Db, recordIds: string[]) {
  return db
    .delete(challanNumbers)
    .where(inArray(challanNumbers.recordId, recordIds));
}

/** Reads every printed number of a type again after its format changed. */
export async function renumberType(
  tx: Transaction,
  company: string,
  typeId: string,
  format: { prefix: string; suffix: string },
) {
  const { head, tail } = numberAffixes(format.prefix, format.suffix);
  const printed = challanNumbers.challanNo;
  // Counted as the database counts them, in whole characters.
  const headSize = [...head].length;
  const tailSize = [...tail].length;
  const middle = sql`substring(${printed}, ${headSize + 1}, char_length(${printed}) - ${headSize + tailSize})`;
  await tx
    .update(challanNumbers)
    .set({
      number: sql`case when left(${printed}, ${headSize}) = ${head} and right(${printed}, ${tailSize}) = ${tail} and ${middle} regexp '^[1-9][0-9]{0,8}$' then cast(${middle} as signed) else 0 end`,
    })
    .where(
      and(
        eq(challanNumbers.companyId, company),
        eq(challanNumbers.typeId, typeId),
      ),
    );
}

/**
 * Whether the type already printed this number in its present format, or with
 * `orHigher` this one or any after it.
 */
export async function isNumberUsed(
  tx: Transaction,
  type: Pick<TypeRow, "id" | "companyId" | "resetOnFinancialYear">,
  date: string,
  number: number,
  orHigher = false,
): Promise<boolean> {
  const rows = await tx
    .select({ recordId: challanNumbers.recordId })
    .from(challanNumbers)
    .where(
      and(
        eq(challanNumbers.companyId, type.companyId),
        eq(challanNumbers.typeId, type.id),
        (orHigher ? gte : eq)(challanNumbers.number, number),
        inYear(type, date),
      ),
    )
    .limit(1)
    .for("update");
  return rows.length > 0;
}
