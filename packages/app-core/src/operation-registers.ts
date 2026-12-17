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
  PackingRegisterCriteria,
  ReceiveStockChoice,
  StockChoice,
} from "@kataria-syntex/shared/packing-challan-core";
import {
  operationSaveStatusSchema,
  type ChallanSave,
  type ChallanSeriesSettingsSave,
  type JobWorkReceiveSave,
  type JobWorkSendClose,
  type JobWorkSendSave,
  type OperationRecords,
  type PackingSave,
} from "@kataria-syntex/shared/packing-challan";
import type {
  ColorRecipeDelete,
  ColorRecipeSave,
} from "@kataria-syntex/shared/color-recipe-save";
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
  packing: PackingRegisterCriteria;
  challan: ChallanRegisterCriteria;
  job_work_send: JobWorkSendRegisterCriteria;
  job_work_receive: JobWorkReceiveRegisterCriteria;
};

/** The save body each operation kind writes. */
export type OperationSave = {
  packing: PackingSave;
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
};

/** API path of each operation register; `api()` adds the `/api` prefix. */
const OPERATION_PATHS = {
  packing: "/packing",
  challan: "/challans",
  job_work_send: "/job-work/sends",
  job_work_receive: "/job-work/receives",
} as const satisfies Record<OperationKind, string>;

const scope = (company: string) => new URLSearchParams({ company });

export async function readOperationSaveStatus(
  kind: OperationKind | "color_recipe",
  reference: StockOperationReference,
) {
  const path =
    kind === "color_recipe" ? "/color-recipes" : OPERATION_PATHS[kind];
  const params = new URLSearchParams({ createdAt: reference.createdAt });
  return operationSaveStatusSchema.parse(
    await api<unknown>(
      `${path}/operations/${encodeURIComponent(reference.id)}?${params}`,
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

/** Next Job Work Send number for a date; the server owns the series. */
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

/** Received lots Packing can pull back in through its Receive link. */
export function listReceiveStock(
  companyId: string,
  search?: string,
  limit?: number,
) {
  const params = new URLSearchParams({ company: companyId });
  if (search) params.set("q", search);
  if (limit !== undefined) params.set("limit", String(limit));
  return api<ReceiveStockChoice[]>(
    `${OPERATION_PATHS.job_work_receive}/stock?${params.toString()}`,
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

export function saveColorRecipeEntry(
  body: ColorRecipeSave,
  operation: StockOperationReference,
) {
  return api<{ id: string }>("/color-recipes", {
    method: "POST",
    body,
    operation,
  });
}

export function deleteColorRecipeEntry(body: ColorRecipeDelete) {
  return api<void>("/color-recipes", { method: "DELETE", body });
}
