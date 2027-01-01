import { and, desc, eq, isNull, ne } from "drizzle-orm";
import {
  challanDraftRecordSchema,
  operationRequestResultSchema,
  type ChallanDraftFields,
  type ChallanDraftRecord,
  type ChallanDraftSave,
} from "@kataria-syntex/shared/challan";
import {
  canEdit,
  canView,
  type AccessArea,
} from "@kataria-syntex/shared/access";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { AuthorizationError } from "../auth/errors";
import { businessTransaction } from "../auth/permissions";
import type { Actor } from "../auth/session";
import { challanDrafts } from "../db/schema";
import type { Database, Db, Transaction } from "../lib/db";
import { executeStockOperation, OperationError } from "../lib/stock-operation";
import { lockCompany } from "./job-work";
import {
  buildDraftRecord,
  draftKind,
  RegisterError,
} from "./operation-register-rules";

type DraftRow = typeof challanDrafts.$inferSelect;

function decodeDraft(row: Pick<DraftRow, "data">): ChallanDraftRecord {
  try {
    return challanDraftRecordSchema.parse(JSON.parse(row.data));
  } catch {
    throw new OperationError("operation_corrupt", 500);
  }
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

function resolveCompany(input: ChallanDraftSave, queryCompany: string): string {
  if (input.fields.companyId && input.fields.companyId !== queryCompany) {
    throw new RegisterError("invalid_request", 400);
  }
  return queryCompany;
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

/** Runs once for its save reference, so a repeat never leaves a second draft. */
export function createChallanDraft(
  db: Database,
  auth: Actor,
  input: ChallanDraftSave,
  queryCompany: string,
  operation: StockOperationReference,
): Promise<ChallanDraftRecord> {
  return businessTransaction(db, auth, async (tx) => {
    const company = resolveCompany(input, queryCompany);
    const { id } = await executeStockOperation(
      tx,
      {
        ...operation,
        userId: auth.userId,
        scope: "challan.draft",
        payload: { company, input },
      },
      operationRequestResultSchema,
      async () => {
        await lockCompany(tx, company);
        const now = new Date().toISOString();
        const record = buildDraftRecord(input.fields, {
          companyId: company,
          id: crypto.randomUUID(),
          revision: 1,
          createdAt: now,
          updatedAt: now,
        });
        assertDraftAccess(auth, record, canEdit);
        await tx.insert(challanDrafts).values({
          id: record.id,
          companyId: company,
          challanType: record.challanType,
          data: JSON.stringify(record),
          revision: record.revision,
          createdAt: now,
          updatedAt: now,
        });
        return { id: record.id };
      },
    );
    return getChallanDraft(tx, auth, company, id);
  });
}

export function updateChallanDraft(
  db: Database,
  auth: Actor,
  id: string,
  input: ChallanDraftSave,
  queryCompany: string,
): Promise<ChallanDraftRecord> {
  return businessTransaction(db, auth, async (tx) => {
    const company = resolveCompany(input, queryCompany);
    await lockCompany(tx, company);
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
    const record = buildDraftRecord(input.fields, {
      companyId: company,
      id,
      revision: previous.revision + 1,
      createdAt: previous.createdAt,
      updatedAt: now,
    });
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
    await lockCompany(tx, company);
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
      canEdit,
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
