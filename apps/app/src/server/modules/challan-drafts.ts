import { and, desc, eq, isNull, ne } from "drizzle-orm";
import {
  challanDraftFieldsSchema,
  challanDraftRecordSchema,
  type ChallanDraftFields,
  type ChallanDraftRecord,
  type ChallanDraftSave,
} from "@kataria-syntex/shared/challan";
import {
  canDelete,
  canEdit,
  canView,
  type AccessArea,
} from "@kataria-syntex/shared/access";
import { AuthorizationError } from "../auth/errors";
import { businessTransaction } from "../auth/permissions";
import type { Actor } from "../auth/session";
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
  return fields.challanType === "job_work" ? "job_work" : "challan";
}

/** The access area of the record a draft will become. */
function draftArea(
  fields: Pick<ChallanDraftFields, "challanType">,
): AccessArea {
  return draftKind(fields) === "job_work" ? "job_work" : "challans";
}

function assertDraftAccess(
  auth: Actor,
  draft: Pick<ChallanDraftFields, "challanType">,
  allowed: typeof canView,
) {
  if (!allowed(auth, draftArea(draft))) throw new AuthorizationError();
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

/** Without a kind, lists the drafts of the areas the person can view. */
export async function listChallanDrafts(
  db: Db,
  auth: Actor,
  company: string,
  requested?: "challan" | "job_work",
): Promise<ChallanDraftRecord[]> {
  const viewable = {
    challan: canView(auth, "challans"),
    job_work: canView(auth, "job_work"),
  };
  const both = viewable.challan && viewable.job_work;
  const kind =
    requested ?? (both ? undefined : viewable.challan ? "challan" : "job_work");
  if (kind && !viewable[kind]) throw new AuthorizationError();
  const kindFilter =
    kind === "job_work"
      ? eq(challanDrafts.challanType, "job_work")
      : kind === "challan"
        ? ne(challanDrafts.challanType, "job_work")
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
  auth: Actor,
  company: string,
  id: string,
): Promise<ChallanDraftRecord> {
  const [row] = await db
    .select()
    .from(challanDrafts)
    .where(and(eq(challanDrafts.id, id), eq(challanDrafts.companyId, company)))
    .limit(1);
  if (!row) throw new RegisterError("not_found", 404);
  const draft = decodeDraft(row);
  assertDraftAccess(auth, draft, canView);
  return draft;
}

export function createChallanDraft(
  db: Database,
  auth: Actor,
  input: ChallanDraftSave,
  queryCompany?: string,
): Promise<ChallanDraftRecord> {
  return businessTransaction(db, auth, async (tx) => {
    const company = resolveCompany(input, queryCompany);
    await lockActiveCompany(tx, company);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const record = recordFromFields(input.fields, company, id, 1, now, now);
    assertDraftAccess(auth, record, canEdit);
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
  auth: Actor,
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
    assertDraftAccess(auth, previous, canEdit);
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
    // A draft may change type, which moves it to another area.
    assertDraftAccess(auth, record, canEdit);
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
  auth: Actor,
  id: string,
  company: string,
): Promise<void> {
  return businessTransaction(db, auth, async (tx) => {
    await lockActiveCompany(tx, company);
    const [row] = await tx
      .select({ challanType: challanDrafts.challanType })
      .from(challanDrafts)
      .where(
        and(eq(challanDrafts.id, id), eq(challanDrafts.companyId, company)),
      )
      .limit(1)
      .for("update");
    if (!row) throw new RegisterError("not_found", 404);
    assertDraftAccess(
      auth,
      { challanType: row.challanType as ChallanDraftFields["challanType"] },
      canDelete,
    );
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
  kind: "challan" | "job_work",
): Promise<ChallanDraftRecord> {
  const [row] = await tx
    .select()
    .from(challanDrafts)
    .where(and(eq(challanDrafts.id, id), eq(challanDrafts.companyId, company)))
    .limit(1)
    .for("update");
  if (!row) throw new RegisterError("not_found", 404);
  const draft = decodeDraft(row);
  if (draftKind(draft) !== kind) {
    throw new RegisterError("invalid_request", 400);
  }
  return draft;
}
