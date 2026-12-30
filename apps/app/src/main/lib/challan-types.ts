/** The firm's challan types as forms read them, and the type last used. */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { listChallanTypes } from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type {
  ChallanType,
  ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import { useAccess } from "@/ui/hooks/use-access";
import { registerAccountKey } from "./query";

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
    placeholderData: (previous, held) =>
      held?.queryKey[1] === account && held.queryKey[2] === companyId
        ? previous
        : undefined,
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

/** Remembered on this device only, so each person keeps their own habit. */
export function rememberChallanType(
  companyId: string,
  type: Pick<ChallanTypeSetting, "id" | "challanType">,
) {
  try {
    localStorage.setItem(lastKey(companyId, "any"), type.id);
    localStorage.setItem(lastKey(companyId, type.challanType), type.id);
  } catch {
    // Without storage the first type opens instead.
  }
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
