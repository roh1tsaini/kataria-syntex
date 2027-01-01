import type {
  ChallanNumberCheck,
  ChallanRegisterCriteria,
  ChallanSummary,
  ChallanTypeSetting,
  OperationCursor,
  OperationKind,
} from "@kataria-syntex/shared/challan-core";
import type { JobWorkSave } from "@kataria-syntex/shared/job-work-flow";
import {
  operationSaveStatusSchema,
  type ChallanDraftRecord,
  type ChallanDraftSave,
  type ChallanRegisterRecord,
  type ChallanSave,
  type ChallanTypeSave,
  type OperationRecords,
} from "@kataria-syntex/shared/challan";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { api } from "./api";

export type { OperationCursor };

/** The save body each operation kind writes. */
type OperationSave = {
  challan: ChallanSave;
  job_work: JobWorkSave;
};

type ChallanPage = {
  records: ChallanRegisterRecord[];
  next: OperationCursor | null;
  /** Counted for the first page only. */
  summary: ChallanSummary | null;
};

type OperationRecordDetail<K extends OperationKind> = {
  record: OperationRecords[K];
};

/** API path of each operation register; `api()` adds the `/api` prefix. */
const OPERATION_PATHS = {
  challan: "/challans",
  job_work: "/job-work/records",
} as const satisfies Record<OperationKind, string>;

const scope = (company: string) => new URLSearchParams({ company });

export async function readOperationSaveStatus(
  kind: OperationKind,
  reference: StockOperationReference,
) {
  const params = new URLSearchParams({ createdAt: reference.createdAt });
  return operationSaveStatusSchema.parse(
    await api<unknown>(
      `${OPERATION_PATHS[kind]}/operations/${encodeURIComponent(reference.id)}?${params}`,
    ),
  );
}

/** Every challan the person may see, of every type, in one list. */
export function listChallans(
  criteria: ChallanRegisterCriteria,
  cursor?: OperationCursor,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(criteria)) {
    if (value === undefined || value === "") continue;
    query.set(key, String(value));
  }
  if (cursor) query.set("cursor", JSON.stringify(cursor));
  return api<ChallanPage>(`${OPERATION_PATHS.challan}?${query.toString()}`, {
    signal,
  });
}

export function readOperationRecord<K extends OperationKind>(
  kind: K,
  company: string,
  id: string,
  signal?: AbortSignal,
) {
  return api<OperationRecordDetail<K>>(
    `${OPERATION_PATHS[kind]}/${encodeURIComponent(id)}?${scope(company)}`,
    { signal },
  );
}

export function listChallanTypes(
  company: string,
  date?: string,
  signal?: AbortSignal,
) {
  const params = scope(company);
  if (date) params.set("date", date);
  return api<{ types: ChallanTypeSetting[] }>(
    `${OPERATION_PATHS.challan}/types?${params.toString()}`,
    { signal },
  );
}

/** What a typed number would do. `record` is the challan being edited. */
export function checkChallanNumber(
  input: {
    company: string;
    typeId: string;
    date: string;
    number: number;
    record: string | null;
  },
  signal?: AbortSignal,
) {
  const params = scope(input.company);
  params.set("date", input.date);
  params.set("number", String(input.number));
  if (input.record) params.set("record", input.record);
  return api<ChallanNumberCheck>(
    `${OPERATION_PATHS.challan}/types/${encodeURIComponent(input.typeId)}/number?${params.toString()}`,
    { signal },
  );
}

/** `first` sets up a fixed challan, and fails when someone already has. */
export function saveChallanType(
  body: ChallanTypeSave,
  id: string | null,
  first = id === null,
) {
  return api<{ id: string }>(
    `${OPERATION_PATHS.challan}/types${id ? `/${encodeURIComponent(id)}` : ""}`,
    { method: first ? "POST" : "PUT", body },
  );
}

export function deleteChallanType(company: string, id: string) {
  return api<void>(
    `${OPERATION_PATHS.challan}/types/${encodeURIComponent(id)}?${scope(company)}`,
    { method: "DELETE" },
  );
}

export function listChallanDrafts(
  company: string,
  kind?: "challan" | "job_work",
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ company });
  if (kind) params.set("kind", kind);
  return api<{ drafts: ChallanDraftRecord[] }>(
    `/challans/drafts?${params.toString()}`,
    { signal },
  );
}

export function readChallanDraft(
  company: string,
  id: string,
  signal?: AbortSignal,
) {
  return api<{ draft: ChallanDraftRecord }>(
    `/challans/drafts/${encodeURIComponent(id)}?${scope(company)}`,
    { signal },
  );
}

export function saveChallanDraft(
  company: string,
  body: ChallanDraftSave,
  id: string | null,
  operation: StockOperationReference,
) {
  const params = scope(company);
  return api<{ id: string; draft: ChallanDraftRecord }>(
    `/challans/drafts${id ? `/${encodeURIComponent(id)}` : ""}?${params.toString()}`,
    { method: id ? "PUT" : "POST", body, operation },
  );
}

export function deleteChallanDraft(company: string, id: string) {
  return api<void>(
    `/challans/drafts/${encodeURIComponent(id)}?${scope(company)}`,
    { method: "DELETE" },
  );
}

export function saveOperationEntry<K extends OperationKind>(
  kind: K,
  body: OperationSave[K],
  id: string | null,
  operation: StockOperationReference,
) {
  return api<{ id: string }>(
    OPERATION_PATHS[kind] + (id ? `/${encodeURIComponent(id)}` : ""),
    { method: id ? "PUT" : "POST", body, operation },
  );
}

export function deleteOperationEntry(
  kind: OperationKind,
  company: string,
  id: string,
  revision: number,
) {
  return api<void>(
    `${OPERATION_PATHS[kind]}/${encodeURIComponent(id)}?${scope(company)}`,
    { method: "DELETE", body: { revision } },
  );
}
