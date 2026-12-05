import type {
  ChallanRegisterCriteria,
  ChallanSeriesSetting,
  ChallanSummary,
  OperationCursor,
  OperationKind,
  PackingRegisterCriteria,
  PackingSummary,
  StockChoice,
} from "@kataria-syntex/shared/packing-challan-core";
import {
  operationSaveStatusSchema,
  type ChallanSave,
  type ChallanSeriesSettingsSave,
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

export type OperationPage<K extends OperationKind> = {
  records: OperationRecords[K][];
  next: OperationCursor | null;
  summary: K extends "packing" ? PackingSummary : ChallanSummary;
};

export type OperationRecordDetail<K extends OperationKind> = {
  record: OperationRecords[K];
  lockedBoxIds?: string[];
};

const paths = { packing: "/packing", challan: "/challans" } as const;
const scope = (company: string) => new URLSearchParams({ company });

export async function readOperationSaveStatus(
  kind: OperationKind | "color_recipe",
  reference: StockOperationReference,
) {
  const path = kind === "color_recipe" ? "/color-recipes" : paths[kind];
  const params = new URLSearchParams({ createdAt: reference.createdAt });
  return operationSaveStatusSchema.parse(
    await api<unknown>(
      `${path}/operations/${encodeURIComponent(reference.id)}?${params}`,
    ),
  );
}

export function listOperationRegister<K extends OperationKind>(
  kind: K,
  criteria: K extends "packing"
    ? PackingRegisterCriteria
    : ChallanRegisterCriteria,
  cursor?: OperationCursor,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(criteria)) {
    if (value === undefined || value === "" || value === false) continue;
    query.set(key, value === true ? "1" : String(value));
  }
  if (cursor) query.set("cursor", JSON.stringify(cursor));
  return api<OperationPage<K>>(`${paths[kind]}?${query.toString()}`, {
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
    `${paths[kind]}/${encodeURIComponent(id)}?${scope(company)}`,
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
    `${paths[kind]}/${encodeURIComponent(id)}/history?${scope(company)}`,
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
    `${paths[kind]}/${encodeURIComponent(id)}/versions/${version}/restore?${scope(company)}`,
    { method: "POST" },
  );
}

export function listOperationStock(
  kind: OperationKind,
  company: string,
  signal?: AbortSignal,
) {
  return api<{ stock: StockChoice[] }>(
    `${paths[kind]}/stock?${scope(company)}`,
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
    `${paths.challan}/next-number?${params.toString()}`,
    { signal: effectiveSignal },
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
    `${paths.challan}/series-settings?${params.toString()}`,
    { signal },
  );
}

export function saveChallanSeriesSettings(body: ChallanSeriesSettingsSave) {
  return api<{ settings: ChallanSeriesSetting[] }>(
    `${paths.challan}/series-settings`,
    { method: "PUT", body },
  );
}

export function saveOperationEntry<K extends OperationKind>(
  kind: K,
  body: { packing: PackingSave; challan: ChallanSave }[K],
  id: string | null,
  operation: StockOperationReference,
) {
  return api<{ id: string }>(
    paths[kind] + (id ? `/${encodeURIComponent(id)}` : ""),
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
    `${paths[kind]}/${encodeURIComponent(id)}?${scope(company)}`,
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
