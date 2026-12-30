/**
 * The challan types a firm sets up: their names, printed terms and numbering.
 * Nothing is predefined, so a new firm has no type until someone adds one.
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import {
  formatOperationNumber,
  readOperationNumber,
  type ChallanType,
  type ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import type { ChallanTypeSave } from "@kataria-syntex/shared/challan";
import { financialYearKey } from "@kataria-syntex/shared/print-format";
import { businessTransaction } from "../auth/permissions";
import type { Actor } from "../auth/session";
import {
  challanTypes,
  companies,
  operationRecords,
  operationSequences,
} from "../db/schema";
import type { Database, Transaction } from "../lib/db";
import { challanTypeHistory } from "./challan-history";
import { historyActor, recordHistory } from "./history";
import { RegisterError } from "./operation-register-rules";

type TypeRow = typeof challanTypes.$inferSelect;

const MAX_SEQUENCE = 2_147_483_647;

const todayIst = () =>
  new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

/** The counter a number comes from: one per year when numbering restarts. */
const counterYear = (reset: boolean, date: string) =>
  reset ? financialYearKey(date) : "";

/** Short enough for the counter table's `series` column, and never reused. */
const newTypeId = () => crypto.randomUUID().replaceAll("-", "").slice(-16);

function presentType(row: TypeRow, nextNumber: number): ChallanTypeSetting {
  return {
    id: row.id,
    name: row.name,
    challanType: row.challanType as ChallanType,
    prefix: row.prefix,
    suffix: row.suffix,
    terms: row.terms ?? "",
    resetOnFinancialYear: Boolean(row.resetOnFinancialYear),
    nextNumber,
    nextChallanNo: formatOperationNumber(row.prefix, nextNumber, row.suffix),
  };
}

export async function listChallanTypes(
  db: Database,
  company: string,
  date = todayIst(),
): Promise<ChallanTypeSetting[]> {
  const [rows, counters] = await Promise.all([
    db
      .select()
      .from(challanTypes)
      .where(eq(challanTypes.companyId, company))
      .orderBy(asc(challanTypes.createdAt), asc(challanTypes.id)),
    db
      .select()
      .from(operationSequences)
      .where(eq(operationSequences.scope, company)),
  ]);
  const next = new Map(
    counters.map((row) => [`${row.series}|${row.financialYear}`, row]),
  );
  return rows.map((row) =>
    presentType(
      row,
      next.get(
        `${row.id}|${counterYear(Boolean(row.resetOnFinancialYear), date)}`,
      )?.nextNumber ?? 1,
    ),
  );
}

async function lockCompany(tx: Transaction, company: string) {
  const [row] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, company), isNull(companies.deletedAt)))
    .limit(1)
    .for("update");
  if (!row) throw new RegisterError("not_found", 404);
}

async function readCounter(
  tx: Transaction,
  company: string,
  typeId: string,
  financialYear: string,
): Promise<number> {
  const [row] = await tx
    .select({ next: operationSequences.nextNumber })
    .from(operationSequences)
    .where(
      and(
        eq(operationSequences.scope, company),
        eq(operationSequences.series, typeId),
        eq(operationSequences.financialYear, financialYear),
      ),
    )
    .limit(1)
    .for("update");
  return row?.next ?? 1;
}

/**
 * The highest running number already printed in the type's new format. Challans
 * in the Recycle bin count too, because they can come back.
 */
async function highestPrinted(
  tx: Transaction,
  company: string,
  typeId: string,
  input: Pick<ChallanTypeSave, "prefix" | "suffix" | "resetOnFinancialYear">,
  year: string,
): Promise<number> {
  const rows = await tx
    .select({
      challanNo: sql<
        string | null
      >`json_unquote(json_extract(${operationRecords.data}, '$.challanNo'))`,
      date: operationRecords.date,
    })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.companyId, company),
        sql`json_unquote(json_extract(${operationRecords.data}, '$.typeId')) = ${typeId}`,
      ),
    );
  let highest = 0;
  for (const row of rows) {
    if (input.resetOnFinancialYear && financialYearKey(row.date) !== year)
      continue;
    const value = readOperationNumber(
      row.challanNo ?? "",
      input.prefix,
      input.suffix,
    );
    if (value !== null && value > highest) highest = value;
  }
  return highest;
}

/** Adds a type, or changes one. What a type does is fixed once it is added. */
export function saveChallanType(
  db: Database,
  auth: Actor,
  input: ChallanTypeSave,
  id: string | null,
): Promise<{ id: string }> {
  return businessTransaction(db, auth, async (tx) => {
    const company = input.companyId;
    await lockCompany(tx, company);
    const existing = await tx
      .select()
      .from(challanTypes)
      .where(eq(challanTypes.companyId, company))
      .for("update");
    const old = id ? existing.find((row) => row.id === id) : undefined;
    if (id && !old) throw new RegisterError("not_found", 404);
    if (old && old.challanType !== input.challanType)
      throw new RegisterError("invalid_request", 400);
    const name = input.name.toLowerCase();
    if (existing.some((row) => row !== old && row.name.toLowerCase() === name))
      throw new RegisterError("challan_type_taken");

    const typeId = old?.id ?? newTypeId();
    const year = financialYearKey(todayIst());
    const renumbered =
      !old ||
      input.nextNumber !== undefined ||
      old.prefix !== input.prefix ||
      old.suffix !== input.suffix ||
      Boolean(old.resetOnFinancialYear) !== input.resetOnFinancialYear;
    const next =
      input.nextNumber ??
      (old && renumbered
        ? await readCounter(
            tx,
            company,
            typeId,
            input.resetOnFinancialYear ? year : "",
          )
        : 1);
    // One type never prints the same number twice.
    if (
      old &&
      renumbered &&
      (await highestPrinted(tx, company, typeId, input, year)) >= next
    )
      throw new RegisterError("challan_number_used");

    const now = new Date().toISOString();
    const values = {
      name: input.name,
      prefix: input.prefix,
      suffix: input.suffix,
      terms: input.terms || null,
      resetOnFinancialYear: input.resetOnFinancialYear ? 1 : 0,
      updatedAt: now,
    };
    if (old) {
      await tx
        .update(challanTypes)
        .set(values)
        .where(eq(challanTypes.id, typeId));
    } else {
      await tx.insert(challanTypes).values({
        ...values,
        id: typeId,
        companyId: company,
        challanType: input.challanType,
        createdAt: now,
      });
    }
    if (!old || input.nextNumber !== undefined) {
      // Both counters start together, so turning the yearly restart on or off
      // carries on from the same number.
      await tx
        .insert(operationSequences)
        .values(
          ["", year].map((financialYear) => ({
            scope: company,
            series: typeId,
            financialYear,
            nextNumber: next,
          })),
        )
        .onDuplicateKeyUpdate({ set: { nextNumber: next } });
    }
    await recordHistory(tx, historyActor(auth), [
      challanTypeHistory(
        old ? "edited" : "added",
        company,
        { ...input, id: typeId },
        old,
      ),
    ]);
    return { id: typeId };
  });
}

/** Challans already made keep the name and number they were printed with. */
export function deleteChallanType(
  db: Database,
  auth: Actor,
  company: string,
  id: string,
): Promise<void> {
  return businessTransaction(db, auth, async (tx) => {
    await lockCompany(tx, company);
    const [row] = await tx
      .select()
      .from(challanTypes)
      .where(and(eq(challanTypes.id, id), eq(challanTypes.companyId, company)))
      .limit(1)
      .for("update");
    if (!row) throw new RegisterError("not_found", 404);
    await tx.delete(challanTypes).where(eq(challanTypes.id, id));
    await tx
      .delete(operationSequences)
      .where(
        and(
          eq(operationSequences.scope, company),
          eq(operationSequences.series, id),
        ),
      );
    await recordHistory(tx, historyActor(auth), [
      challanTypeHistory("deleted", company, row),
    ]);
  });
}

/**
 * Gives a new challan its number and the type name it prints. Call inside the
 * save's transaction, after the firm is locked.
 */
export async function takeChallanNumber(
  tx: Transaction,
  company: string,
  typeId: string,
  challanType: ChallanType,
  date: string,
): Promise<{ typeName: string; challanNo: string }> {
  const [type] = await tx
    .select()
    .from(challanTypes)
    .where(
      and(eq(challanTypes.id, typeId), eq(challanTypes.companyId, company)),
    )
    .limit(1)
    .for("update");
  if (!type) throw new RegisterError("challan_type_missing");
  if (type.challanType !== challanType)
    throw new RegisterError("invalid_request", 400);
  const reset = Boolean(type.resetOnFinancialYear);
  const next = await readCounter(tx, company, typeId, counterYear(reset, date));
  if (next >= MAX_SEQUENCE)
    throw new RegisterError("operation_number_unavailable");
  // Both counters move, so a later change of the yearly restart never reuses a
  // number.
  await tx
    .insert(operationSequences)
    .values(
      [true, false].map((yearly) => ({
        scope: company,
        series: typeId,
        financialYear: counterYear(yearly, date),
        nextNumber: next + 1,
      })),
    )
    .onDuplicateKeyUpdate({
      set: {
        nextNumber: sql`greatest(${operationSequences.nextNumber}, ${next + 1})`,
      },
    });
  return {
    typeName: type.name,
    challanNo: formatOperationNumber(type.prefix, next, type.suffix),
  };
}
