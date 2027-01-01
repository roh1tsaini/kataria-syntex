/** The firm's challans as forms read them, and the one last used. */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { listChallanTypes } from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  challanTypeOf,
  numberAffixes,
  readOperationNumber,
  type ChallanType,
  type ChallanTypeSetting,
  type FixedChallanId,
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

const lastKey = (companyId: string) => `ks.challan-type.${companyId}`;

function lastTypeId(companyId: string): string | null {
  try {
    return localStorage.getItem(lastKey(companyId));
  } catch {
    return null;
  }
}

/** Remembered on this device only, so each person keeps their own habit. */
export function rememberChallanType(companyId: string, typeId: string) {
  try {
    localStorage.setItem(lastKey(companyId), typeId);
  } catch {
    // Without storage Delivery Challan opens instead.
  }
}

/** What the last challan made here does, so a cold link opens its own frame. */
export function lastChallanKind(companyId: string | null): ChallanType | null {
  const last = companyId && lastTypeId(companyId);
  return last ? challanTypeOf(last) : null;
}

/** Reads the remembered challan type synchronously from already-cached lists. */
export function cachedChallanType(
  account: string | null,
  companyId: string | null,
  use: FixedChallanId | null,
): ChallanTypeSetting | null {
  if (!account || !companyId) return null;
  const entries = appQueryClient.getQueriesData<{
    types: ChallanTypeSetting[];
  }>({
    queryKey: ["operations", account, companyId, "challan", "types"],
  });
  const types = entries.find(([, data]) => data?.types.length)?.[1]?.types;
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
      if (!type.ready) continue;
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

/** The fixed challan a task needs, else the one used last, else the first. */
export function preferredChallanType(
  companyId: string,
  types: readonly ChallanTypeSetting[],
  use: FixedChallanId | null,
): ChallanTypeSetting | null {
  const wanted = use ?? lastTypeId(companyId);
  return (
    types.find((type) => type.id === wanted) ?? (use ? null : types[0]) ?? null
  );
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
