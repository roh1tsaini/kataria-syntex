/**
 * The challan types a firm sets up: their names, printed terms and numbering.
 * Nothing is predefined, so a new firm has no type until someone adds one.
 */
import { indiaToday } from "@kataria-syntex/shared/india-time";
import { and, asc, eq, isNull } from "drizzle-orm";
import {
  formatOperationNumber,
  type ChallanType,
  type ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import type { ChallanTypeSave } from "@kataria-syntex/shared/challan";
import { financialYearKey } from "@kataria-syntex/shared/print-format";
import { businessTransaction } from "../auth/permissions";
import type { Actor } from "../auth/session";
import { challanTypes, companies, operationSequences } from "../db/schema";
import type { Database, Transaction } from "../lib/db";
import { challanTypeHistory } from "./challan-history";
import { isNumberUsed, renumberType, skipUsedNumbers } from "./challan-numbers";
import {
  counterYear,
  readSeriesCounter,
  setSeriesCounters,
} from "./flow-counters";
import { historyActor, recordHistory } from "./history";
import { RegisterError } from "./operation-register-rules";

type TypeRow = typeof challanTypes.$inferSelect;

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
  date = indiaToday(),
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
  const free = await skipUsedNumbers(
    db,
    rows,
    date,
    new Map(
      rows.flatMap((row) => {
        const held = next.get(
          `${row.id}|${counterYear(Boolean(row.resetOnFinancialYear), date)}`,
        );
        return held ? [[row.id, held.nextNumber] as const] : [];
      }),
    ),
  );
  return rows.map((row) => presentType(row, free.get(row.id) ?? 1));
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
    const year = financialYearKey(indiaToday());
    const resetOnFinancialYear = input.resetOnFinancialYear ? 1 : 0;
    const reformatted =
      old && (old.prefix !== input.prefix || old.suffix !== input.suffix);
    if (reformatted) await renumberType(tx, company, typeId, input);
    const numbering = { id: typeId, companyId: company, resetOnFinancialYear };
    // One type never prints the same number twice, and going back to an earlier
    // prefix never lands the count below numbers it already printed.
    const used =
      old && input.nextNumber !== undefined
        ? await isNumberUsed(tx, numbering, indiaToday(), input.nextNumber)
        : reformatted &&
          (await isNumberUsed(
            tx,
            numbering,
            indiaToday(),
            await readSeriesCounter(
              tx,
              company,
              typeId,
              counterYear(input.resetOnFinancialYear, indiaToday()),
              true,
            ),
            true,
          ));
    if (used) throw new RegisterError("challan_number_used");

    const now = new Date().toISOString();
    const values = {
      name: input.name,
      prefix: input.prefix,
      suffix: input.suffix,
      terms: input.terms || null,
      resetOnFinancialYear,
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
      await setSeriesCounters(tx, company, typeId, year, input.nextNumber ?? 1);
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
