import { and, desc, eq, isNull, ne } from "drizzle-orm";
import {
  challanDraftFieldsSchema,
  challanDraftRecordSchema,
  type ChallanDraftFields,
  type ChallanDraftRecord,
  type ChallanDraftSave,
} from "@kataria-syntex/shared/packing-challan";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import { challanDrafts, companies } from "../db/schema";
import type { Database, Db, Transaction } from "../lib/db";
import { OperationError } from "../lib/stock-operation";
import { RegisterError } from "./operation-register-rules";

type DraftRow = typeof challanDrafts.$inferSelect;

function decodeDraft(row: Pick<DraftRow, "data">): ChallanDraftRecord {
  try {
    return challanDraftRecordSchema.parse(JSON.parse(row.data));
  } catch {
    throw new OperationError("operation_corrupt", 500);
  }
}

function uniqueDraftRows(fields: ChallanDraftFields): ChallanDraftFields {
  const seen = new Set<string>();
  return {
    ...fields,
    rows: fields.rows.map((row) => {
      let key = row.key.trim();
      if (!key || seen.has(key)) key = crypto.randomUUID();
      seen.add(key);
      return { ...row, key };
    }),
  };
}

function draftKind(fields: Pick<ChallanDraftFields, "challanType">) {
  return fields.challanType === "job_work_send" ? "job_work_send" : "challan";
}

async function lockActiveCompany(tx: Transaction, company: string) {
  const [row] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, company), isNull(companies.deletedAt)))
    .limit(1)
    .for("update");
  if (!row) throw new RegisterError("not_found", 404);
}

function resolveCompany(
  input: ChallanDraftSave,
  queryCompany?: string,
): string {
  const company = input.companyId ?? input.fields.companyId ?? queryCompany;
  if (!company) throw new RegisterError("invalid_request", 400);
  return company;
}

function recordFromFields(
  fields: ChallanDraftFields,
  company: string,
  id: string,
  revision: number,
  createdAt: string,
  updatedAt: string,
): ChallanDraftRecord {
  const normalized = uniqueDraftRows(
    challanDraftFieldsSchema.parse({ ...fields, companyId: company }),
  );
  return challanDraftRecordSchema.parse({
    ...normalized,
    companyId: company,
    id,
    revision,
    createdAt,
    updatedAt,
  });
}

export function listChallanDrafts(
  db: Db,
  company: string,
  kind?: "challan" | "job_work_send",
): Promise<ChallanDraftRecord[]> {
  const kindFilter =
    kind === "job_work_send"
      ? eq(challanDrafts.challanType, "job_work_send")
      : kind === "challan"
        ? ne(challanDrafts.challanType, "job_work_send")
        : undefined;
  return db
    .select()
    .from(challanDrafts)
    .where(and(eq(challanDrafts.companyId, company), kindFilter))
    .orderBy(desc(challanDrafts.updatedAt), desc(challanDrafts.id))
    .then((rows) => rows.map(decodeDraft));
}

export async function getChallanDraft(
  db: Db,
  company: string,
  id: string,
): Promise<ChallanDraftRecord> {
  const [row] = await db
    .select()
    .from(challanDrafts)
    .where(and(eq(challanDrafts.id, id), eq(challanDrafts.companyId, company)))
    .limit(1);
  if (!row) throw new RegisterError("not_found", 404);
  return decodeDraft(row);
}

export function createChallanDraft(
  db: Database,
  auth: AuthContext,
  input: ChallanDraftSave,
  queryCompany?: string,
): Promise<ChallanDraftRecord> {
  return businessTransaction(db, auth, async (tx) => {
    const company = resolveCompany(input, queryCompany);
    await lockActiveCompany(tx, company);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const record = recordFromFields(input.fields, company, id, 1, now, now);
    await tx.insert(challanDrafts).values({
      id,
      companyId: company,
      challanType: record.challanType,
      data: JSON.stringify(record),
      revision: record.revision,
      createdAt: now,
      updatedAt: now,
    });
    return record;
  });
}

export function updateChallanDraft(
  db: Database,
  auth: AuthContext,
  id: string,
  input: ChallanDraftSave,
  queryCompany?: string,
): Promise<ChallanDraftRecord> {
  return businessTransaction(db, auth, async (tx) => {
    const company = resolveCompany(input, queryCompany);
    await lockActiveCompany(tx, company);
    const [row] = await tx
      .select()
      .from(challanDrafts)
      .where(
        and(eq(challanDrafts.id, id), eq(challanDrafts.companyId, company)),
      )
      .limit(1)
      .for("update");
    if (!row) throw new RegisterError("not_found", 404);
    const previous = decodeDraft(row);
    if (
      input.revision !== undefined &&
      input.revision !== null &&
      previous.revision !== input.revision
    ) {
      throw new RegisterError("operation_revision_changed");
    }
    const now = new Date().toISOString();
    const record = recordFromFields(
      input.fields,
      company,
      id,
      previous.revision + 1,
      previous.createdAt,
      now,
    );
    await tx
      .update(challanDrafts)
      .set({
        challanType: record.challanType,
        data: JSON.stringify(record),
        revision: record.revision,
        updatedAt: now,
      })
      .where(
        and(eq(challanDrafts.id, id), eq(challanDrafts.companyId, company)),
      );
    return record;
  });
}

export function deleteChallanDraft(
  db: Database,
  auth: AuthContext,
  id: string,
  company: string,
): Promise<void> {
  return businessTransaction(db, auth, async (tx) => {
    await lockActiveCompany(tx, company);
    const [row] = await tx
      .select({ id: challanDrafts.id })
      .from(challanDrafts)
      .where(
        and(eq(challanDrafts.id, id), eq(challanDrafts.companyId, company)),
      )
      .limit(1)
      .for("update");
    if (!row) throw new RegisterError("not_found", 404);
    await tx
      .delete(challanDrafts)
      .where(
        and(eq(challanDrafts.id, id), eq(challanDrafts.companyId, company)),
      );
  });
}

/** Lock one draft for conversion in the caller's transaction. */
export async function lockDraftForConversion(
  tx: Transaction,
  company: string,
  id: string,
  kind: "challan" | "job_work_send" | "job_work_receive",
): Promise<ChallanDraftRecord> {
  const [row] = await tx
    .select()
    .from(challanDrafts)
    .where(and(eq(challanDrafts.id, id), eq(challanDrafts.companyId, company)))
    .limit(1)
    .for("update");
  if (!row) throw new RegisterError("not_found", 404);
  const draft = decodeDraft(row);
  if (kind === "job_work_receive" || draftKind(draft) !== kind) {
    throw new RegisterError("invalid_request", 400);
  }
  return draft;
}
