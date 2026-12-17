import { queryOptions, useQuery } from "@tanstack/react-query";
import { readAnalysis } from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type {
  AnalysisCriteria,
  AnalysisResponse,
} from "@kataria-syntex/shared/analysis-core";
import { appQueryClient, registerAccountKey, registerScopeKey } from "./query";

/** The analysis criteria without the company, which the register supplies. */
export type AnalysisRegisterCriteria = Omit<AnalysisCriteria, "company">;

export const analysisKeys = {
  all: ["analysis"] as const,
  scoped: (account: string | null, companyId: string | null) =>
    ["analysis", registerScopeKey(account, companyId)] as const,
};

/**
 * True when a cached analysis scope belongs to this account and company.
 * Without a company it matches every company of the account.
 */
function matchesAnalysisScope(
  scope: string,
  account: string | null,
  companyId: string | null,
): boolean {
  return companyId
    ? scope === registerScopeKey(account, companyId)
    : scope.startsWith(`${account ?? ""}:`);
}

/** Marks every cached analysis tab for one account and company stale. */
export function invalidateAnalysisQueries(
  account: string | null,
  companyId: string | null,
) {
  return appQueryClient.invalidateQueries({
    predicate: ({ queryKey: [dataset, scope] }) =>
      dataset === "analysis" &&
      typeof scope === "string" &&
      matchesAnalysisScope(scope, account, companyId),
  });
}

export function analysisQueryOptions(
  companyId: string | null,
  criteria: AnalysisRegisterCriteria,
) {
  const account = registerAccountKey(useAuth.getState().user);
  return queryOptions({
    queryKey: [...analysisKeys.scoped(account, companyId), criteria],
    enabled: Boolean(companyId),
    queryFn: (): Promise<AnalysisResponse> =>
      readAnalysis({ ...criteria, company: companyId ?? "" }),
  });
}

export function useAnalysis(criteria: AnalysisCriteria) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const { company, ...rest } = criteria;
  return useQuery({
    ...analysisQueryOptions(company, rest),
    enabled: Boolean(account && company),
  });
}
