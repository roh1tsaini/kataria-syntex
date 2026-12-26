import { appQueryClient } from "@/lib/query";
import { orderRowsQuery } from "@/lib/job-work-flow-queries";

export const HOME_LANE_LIMIT = 5;

export const overviewKeys = {
  all: ["overview"] as const,
  scoped: (account: string | null, companyId: string | null) =>
    ["overview", account, companyId] as const,
};

/**
 * Home reads the three live order-row needs (`to_send`, `at_worker`, `ready`),
 * sorted earliest due date first. Reusing `orderRowsQuery` keeps Home in sync
 * with Orders, Job Work, and Challans automatically after any write.
 */
export function homeLaneQuery(
  account: string | null,
  companyId: string,
  needs: "to_send" | "at_worker" | "ready",
) {
  return orderRowsQuery(account, {
    company: companyId,
    needs,
    sort: "due",
    direction: "asc",
  });
}

/**
 * Marks Home overview queries stale for one account and company so the next
 * Home visit shows updated counts and rows.
 */
export async function invalidateOverviewQueries(
  account: string | null,
  companyId: string | null,
): Promise<void> {
  if (!account || !companyId) return;
  await Promise.all([
    appQueryClient.invalidateQueries({
      queryKey: overviewKeys.scoped(account, companyId),
    }),
    appQueryClient.invalidateQueries({
      queryKey: ["job-work-flow", account, companyId, "order-rows"],
    }),
  ]);
}
