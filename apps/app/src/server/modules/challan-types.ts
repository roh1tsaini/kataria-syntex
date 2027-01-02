/**
 * The challans of a firm: their printed terms and numbering. The two fixed ones
 * get a row when someone first sets them up; the custom ones are the firm's own.
 */
import { indiaToday } from "@kataria-syntex/shared/india-time";
import { and, eq } from "drizzle-orm";
import {
  FIXED_CHALLAN_NAMES,
  challanTypeOf,
  formatOperationNumber,
  isChallanNameTaken,
  isFixedChallan,
  withFixedChallans,
  type ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import type { ChallanTypeSave } from "@kataria-syntex/shared/challan";
import { financialYearKey } from "@kataria-syntex/shared/print-format";
import { businessTransaction } from "../auth/permissions";
import type { Actor } from "../auth/session";
import { challanTypes, operationSequences } from "../db/schema";
import type { Database } from "../lib/db";
import { challanTypeHistory } from "./challan-history";
import { isNumberUsed, renumberType, skipUsedNumbers } from "./challan-numbers";
import {
  counterYear,
  readSeriesCounter,
  setSeriesCounters,
} from "./flow-counters";
import { historyActor, recordHistory } from "./history";
import { lockCompany } from "./job-work";
import { RegisterError } from "./operation-register-rules";

type TypeRow = typeof challanTypes.$inferSelect;

/** Short enough for the counter table's `series` column, and never reused. */
const newTypeId = () => crypto.randomUUID().replaceAll("-", "").slice(-16);

function presentType(row: TypeRow, nextNumber: number): ChallanTypeSetting {
  return {
    id: row.id,
    name: row.name,
    challanType: challanTypeOf(row.id),
    prefix: row.prefix,
    suffix: row.suffix,
    terms: row.terms ?? "",
    resetOnFinancialYear: Boolean(row.resetOnFinancialYear),
    nextNumber,
    nextChallanNo: formatOperationNumber(row.prefix, nextNumber, row.suffix),
    ready: true,
  };
}

export async function listChallanTypes(
  db: Database,
  company: string,
  date = indiaToday(),
): Promise<ChallanTypeSetting[]> {
  const [rows, counters] = await Promise.all([
    db.select().from(challanTypes).where(eq(challanTypes.companyId, company)),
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
  return withFixedChallans(
    rows.map((row) => presentType(row, free.get(row.id) ?? 1)),
  );
}

/** Adds a custom challan, sets a fixed one up for the first time, or edits one. */
export function saveChallanType(
  db: Database,
  auth: Actor,
  input: ChallanTypeSave,
  id: string | null,
  first = id === null,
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
    if (old && first) throw new RegisterError("challan_type_ready");
    if (!old && !first) throw new RegisterError("not_found", 404);
    const typeId = id ?? newTypeId();
    if (isFixedChallan(typeId)) {
      if (input.name !== FIXED_CHALLAN_NAMES[typeId])
        throw new RegisterError("invalid_request", 400);
    } else if (
      isChallanNameTaken(
        input.name,
        existing.flatMap((row) => (row === old ? [] : [row.name])),
      )
    )
      throw new RegisterError("challan_type_taken");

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

    const numberBefore =
      old && input.nextNumber !== undefined
        ? await readSeriesCounter(
            tx,
            company,
            typeId,
            counterYear(Boolean(old.resetOnFinancialYear), indiaToday()),
            true,
          )
        : undefined;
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
        .where(
          and(eq(challanTypes.companyId, company), eq(challanTypes.id, typeId)),
        );
    } else {
      await tx.insert(challanTypes).values({
        ...values,
        id: typeId,
        companyId: company,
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
        old && { ...old, nextNumber: numberBefore },
      ),
    ]);
    return { id: typeId };
  });
}

/** Only a custom one. Its saved challans keep their name and number. */
export function deleteChallanType(
  db: Database,
  auth: Actor,
  company: string,
  id: string,
): Promise<void> {
  if (isFixedChallan(id)) throw new RegisterError("invalid_request", 400);
  return businessTransaction(db, auth, async (tx) => {
    await lockCompany(tx, company);
    const mine = and(
      eq(challanTypes.companyId, company),
      eq(challanTypes.id, id),
    );
    const [row] = await tx
      .select()
      .from(challanTypes)
      .where(mine)
      .limit(1)
      .for("update");
    if (!row) throw new RegisterError("not_found", 404);
    await tx.delete(challanTypes).where(mine);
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
