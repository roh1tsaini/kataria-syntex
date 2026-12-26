import type {
  ChallanRegisterCriteria,
  ChallanSeriesSetting,
  JobWorkRegisterCriteria,
  OperationCursor,
  OperationKind,
  OperationSummary,
} from "@kataria-syntex/shared/challan-core";
import type { JobWorkSave } from "@kataria-syntex/shared/job-work-flow";
import {
  operationSaveStatusSchema,
  type ChallanDraftRecord,
  type ChallanDraftSave,
  type ChallanSave,
  type ChallanSeriesSettingsSave,
  type OperationRecords,
} from "@kataria-syntex/shared/challan";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { api } from "./api";

export type { OperationCursor };

/** The register criteria each operation kind reads. */
export type OperationRegisterCriteria = {
  challan: ChallanRegisterCriteria;
  job_work: JobWorkRegisterCriteria;
};

/** The save body each operation kind writes. */
export type OperationSave = {
  challan: ChallanSave;
  job_work: JobWorkSave;
};

export type OperationPage<K extends OperationKind> = {
  records: OperationRecords[K][];
  next: OperationCursor | null;
  summary: OperationSummary[K];
};

export type OperationRecordDetail<K extends OperationKind> = {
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

export function listOperationRegister<K extends OperationKind>(
  kind: K,
  criteria: OperationRegisterCriteria[K],
  cursor?: OperationCursor,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(criteria)) {
    if (value === undefined || value === "") continue;
    query.set(key, String(value));
  }
  if (cursor) query.set("cursor", JSON.stringify(cursor));
  return api<OperationPage<K>>(`${OPERATION_PATHS[kind]}?${query.toString()}`, {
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

export function listChallanSeriesSettings(
  company: string,
  date?: string,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ company });
  if (date) params.set("date", date);
  return api<{ settings: ChallanSeriesSetting[] }>(
    `${OPERATION_PATHS.challan}/series-settings?${params.toString()}`,
    { signal },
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
) {
  const params = scope(company);
  return api<{ id: string; draft: ChallanDraftRecord }>(
    `/challans/drafts${id ? `/${encodeURIComponent(id)}` : ""}?${params.toString()}`,
    { method: id ? "PUT" : "POST", body },
  );
}

export function deleteChallanDraft(company: string, id: string) {
  return api<void>(
    `/challans/drafts/${encodeURIComponent(id)}?${scope(company)}`,
    { method: "DELETE" },
  );
}

export function saveChallanSeriesSettings(body: ChallanSeriesSettingsSave) {
  return api<{ settings: ChallanSeriesSetting[] }>(
    `${OPERATION_PATHS.challan}/series-settings`,
    { method: "PUT", body },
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
