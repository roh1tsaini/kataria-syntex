/** The firm's challan types as forms read them, and the type last used. */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { listChallanTypes } from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  numberAffixes,
  readOperationNumber,
  type ChallanType,
  type ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import {
  financialYearDisplay,
  financialYearLabel,
} from "@kataria-syntex/shared/print-format";
import { useAccess } from "@/ui/hooks/use-access";
import { keepRowsWhen, appQueryClient, registerAccountKey } from "./query";

export function challanTypesQuery(
  account: string | null,
  companyId: string,
  date: string,
) {
  return {
    queryKey: ["operations", account, companyId, "challan", "types", date],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      listChallanTypes(companyId, date, signal),
    staleTime: 30_000,
  };
}

/** `date` decides the next number of a type that restarts every year. */
export function useChallanTypes(companyId: string | null, date: string) {
  const account = useAuth((state) => registerAccountKey(state.user));
  return useQuery({
    ...challanTypesQuery(account, companyId ?? "", date),
    enabled: Boolean(account && companyId),
    // A new date keeps the list in place. Another firm's types never show.
    placeholderData: keepRowsWhen(
      ([, owner, company]) => owner === account && company === companyId,
    ),
  });
}

const NO_TYPES: readonly ChallanTypeSetting[] = [];

/** The types this person may make a challan of. */
export function useChallanTypeChoices(companyId: string | null, date: string) {
  const query = useChallanTypes(companyId, date);
  const { edit: dispatch } = useAccess("challans");
  const { edit: jobWork } = useAccess("job_work");
  const all = query.data?.types ?? NO_TYPES;
  const types = useMemo(
    () =>
      all.filter((type) =>
        type.challanType === "job_work" ? jobWork : dispatch,
      ),
    [all, dispatch, jobWork],
  );
  return { query, types };
}

const lastKey = (companyId: string, use: ChallanType | "any") =>
  `ks.challan-type.${companyId}.${use}`;
const lastKindKey = (companyId: string) => `ks.challan-type-kind.${companyId}`;

/** Remembered on this device only, so each person keeps their own habit. */
export function rememberChallanType(
  companyId: string,
  type: Pick<ChallanTypeSetting, "id" | "challanType">,
) {
  try {
    localStorage.setItem(lastKey(companyId, "any"), type.id);
    localStorage.setItem(lastKey(companyId, type.challanType), type.id);
    localStorage.setItem(lastKindKey(companyId), type.challanType);
  } catch {
    // Without storage the first type opens instead.
  }
}

/** The last challan kind used on this device, so a cold link opens its own frame. */
export function preferredChallanKind(
  companyId: string | null,
  use: ChallanType | null,
): ChallanType | null {
  if (use) return use;
  if (!companyId) return null;
  try {
    const raw = localStorage.getItem(lastKindKey(companyId));
    if (raw === "job_work" || raw === "delivery" || raw === "custom")
      return raw;
  } catch {
    return null;
  }
  return null;
}

/** Reads the remembered challan type synchronously from already-cached lists. */
export function cachedChallanType(
  account: string | null,
  companyId: string | null,
  use: ChallanType | null,
  preferredDate?: string,
): ChallanTypeSetting | null {
  if (!account || !companyId) return null;
  const entries = appQueryClient.getQueriesData<{
    types: ChallanTypeSetting[];
  }>({
    queryKey: ["operations", account, companyId, "challan", "types"],
  });
  const dated = preferredDate
    ? entries.find(([key]) => key[5] === preferredDate && key[1] === account)
    : undefined;
  const types = (dated ?? entries.find(([, data]) => data?.types.length))?.[1]
    ?.types;
  if (!types?.length) return null;
  return preferredChallanType(companyId, types, use);
}

/**
 * A printed number split by the type it belongs to, from types already in
 * memory, so a loading frame draws the number as its form will.
 */
export function cachedNumberParts(challanNo: string): {
  head: string;
  digits: string;
  tail: string;
} | null {
  const entries = appQueryClient.getQueriesData<{
    types: ChallanTypeSetting[];
  }>({
    predicate: ({ queryKey }) =>
      queryKey[0] === "operations" &&
      queryKey[3] === "challan" &&
      queryKey[4] === "types",
  });
  for (const [, data] of entries)
    for (const type of data?.types ?? []) {
      const number = readOperationNumber(challanNo, type.prefix, type.suffix);
      if (number !== null)
        return {
          ...numberAffixes(type.prefix, type.suffix),
          digits: String(number),
        };
    }
  return null;
}

/** Maps a challan kind to the matching loading form variant. */
export function workFormForChallanType(
  type: ChallanType | null | undefined,
): "challan" | "custom" | "jobWork" {
  if (type === "job_work") return "jobWork";
  if (type === "custom") return "custom";
  return "challan";
}

/** The type last used for this kind of challan, else the first one added. */
export function preferredChallanType(
  companyId: string,
  types: readonly ChallanTypeSetting[],
  use: ChallanType | null,
): ChallanTypeSetting | null {
  const fitting = use
    ? types.filter((type) => type.challanType === use)
    : types;
  let last: string | null = null;
  try {
    last = localStorage.getItem(lastKey(companyId, use ?? "any"));
  } catch {
    last = null;
  }
  return fitting.find((type) => type.id === last) ?? fitting[0] ?? null;
}

/** The financial year of a saved challan, only where its numbers restart. */
export function usePrintedYear(
  companyId: string,
  record:
    | { typeId: string | null; date: string; financialYear: string | null }
    | undefined,
): string {
  const { data } = useChallanTypes(companyId, record?.date ?? "2026-01-01");
  const type = data?.types.find(({ id }) => id === record?.typeId);
  if (!record || !type?.resetOnFinancialYear) return "";
  return financialYearDisplay(
    record.financialYear || financialYearLabel(record.date),
  );
}
