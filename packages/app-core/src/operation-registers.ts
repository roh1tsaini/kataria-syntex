import type {
  AnalysisCriteria,
  AnalysisResponse,
} from "@kataria-syntex/shared/analysis-core";
import type {
  ChallanRegisterCriteria,
  ChallanSeriesSetting,
  JobWorkReceiveRegisterCriteria,
  JobWorkSendRegisterCriteria,
  OperationCursor,
  OperationKind,
  OperationSummary,
  StockChoice,
} from "@kataria-syntex/shared/packing-challan-core";
import {
  operationSaveStatusSchema,
  type ChallanDraftRecord,
  type ChallanDraftSave,
  type ChallanDraftType,
  type ChallanSave,
  type ChallanSeriesSettingsSave,
  type JobWorkReceiveSave,
  type JobWorkSendClose,
  type JobWorkSendSave,
  type OperationRecords,
} from "@kataria-syntex/shared/packing-challan";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { api } from "./api";

export type { OperationCursor };

export type OperationVersion = {
  version: number;
  kind: string;
  at: string;
  byName: string;
  before: unknown;
  data: unknown;
};

/** The register criteria each operation kind reads. */
export type OperationRegisterCriteria = {
  challan: ChallanRegisterCriteria;
  job_work_send: JobWorkSendRegisterCriteria;
  job_work_receive: JobWorkReceiveRegisterCriteria;
};

/** The save body each operation kind writes. */
export type OperationSave = {
  challan: ChallanSave;
  job_work_send: JobWorkSendSave;
  job_work_receive: JobWorkReceiveSave;
};

export type OperationPage<K extends OperationKind> = {
  records: OperationRecords[K][];
  next: OperationCursor | null;
  summary: OperationSummary[K];
};

export type OperationRecordDetail<K extends OperationKind> = {
  record: OperationRecords[K];
  lockedBoxIds?: string[];
  /** Job Work Receive detail: total sent weight of its linked sends. */
  linkedSendSentKg?: number;
  /** Job Work Receive detail: cumulative received weight on those sends. */
  linkedSendCumulativeReceivedKg?: number;
};

/** API path of each operation register; `api()` adds the `/api` prefix. */
const OPERATION_PATHS = {
  challan: "/challans",
  job_work_send: "/job-work/sends",
  job_work_receive: "/job-work/receives",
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
    if (value === undefined || value === "" || value === false) continue;
    query.set(key, value === true ? "1" : String(value));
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

export function readOperationHistory(
  kind: OperationKind,
  company: string,
  id: string,
  signal?: AbortSignal,
) {
  return api<{ versions: OperationVersion[] }>(
    `${OPERATION_PATHS[kind]}/${encodeURIComponent(id)}/history?${scope(company)}`,
    { signal },
  );
}

export function restoreOperationVersionEntry(
  kind: OperationKind,
  company: string,
  id: string,
  version: number,
) {
  return api<{ id: string }>(
    `${OPERATION_PATHS[kind]}/${encodeURIComponent(id)}/versions/${version}/restore?${scope(company)}`,
    { method: "POST" },
  );
}

/** Packed stock choices; `recordId` keeps the edited record's own boxes. */
export function listOperationStock(
  kind: OperationKind,
  company: string,
  search?: string,
  recordId?: string,
  signal?: AbortSignal,
) {
  const params = scope(company);
  if (search) params.set("q", search);
  if (recordId) params.set("recordId", recordId);
  return api<{ stock: StockChoice[] }>(
    `${OPERATION_PATHS[kind]}/stock?${params.toString()}`,
    { signal },
  );
}

export function readNextChallanNumber(
  company: string,
  series: string,
  dateOrSignal?: string | AbortSignal,
  signal?: AbortSignal,
) {
  const date = typeof dateOrSignal === "string" ? dateOrSignal : undefined;
  const effectiveSignal =
    typeof dateOrSignal === "string" ? signal : dateOrSignal;
  const params = new URLSearchParams({ company, series });
  if (date) params.set("date", date);
  return api<{ number: string }>(
    `${OPERATION_PATHS.challan}/next-number?${params.toString()}`,
    { signal: effectiveSignal },
  );
}

/** Next Job Work Challan (`job_work_send`) number for a date; the server owns the series. */
export function readNextJobWorkSendNumber(companyId: string, date: string) {
  const params = new URLSearchParams({ company: companyId, date });
  return api<{ number: string }>(
    `${OPERATION_PATHS.job_work_send}/next-number?${params.toString()}`,
  );
}

/** Close or reopen a send so it stops asking for pending returns. */
export function closeJobWorkSend(
  company: string,
  id: string,
  input: JobWorkSendClose,
) {
  return api<{ id: string }>(
    `${OPERATION_PATHS.job_work_send}/${encodeURIComponent(id)}/close?${scope(company)}`,
    { method: "POST", body: input },
  );
}

/** Quantity-only inward/outward match rows for one analysis tab. */
export function readAnalysis(criteria: AnalysisCriteria) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(criteria)) {
    if (value === undefined || value === "") continue;
    query.set(key, String(value));
  }
  return api<AnalysisResponse>(`/analysis?${query.toString()}`);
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
  kind?: "challan" | "job_work_send",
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

export function draftKindOf(
  fields: Pick<ChallanDraftRecord, "challanType">,
): "challan" | "job_work_send" {
  return fields.challanType === "job_work_send" ? "job_work_send" : "challan";
}

export type { ChallanDraftType };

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
