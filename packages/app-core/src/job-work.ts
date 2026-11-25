import {
  type JobSend,
  type WorkerSendBalanceRecord,
} from "@kataria-syntex/shared";
import type { RegisterSort } from "./registers";
import { create } from "zustand";
import { registerDataCache } from "./data-caches";

export const useJobWorkPicks = create<{
  tares: Record<string, { tubeId: string | null; bagId: string | null }>;
  remember: (
    denier: string | null,
    tubeId: string | null,
    bagId: string | null,
  ) => void;
}>()((set) => ({
  tares: {},
  remember: (denier, tubeId, bagId) =>
    set((state) => ({
      tares: { ...state.tares, [denier ?? ""]: { tubeId, bagId } },
    })),
}));
registerDataCache(() => useJobWorkPicks.setState({ tares: {} }));

export type JobWorkFilters = {
  workerId: string;
  status: "all" | "pending" | "completed";
};
export type JobWorkSortKey = "date" | "workerName" | "pendingKg";
const jobSendSortCollator = new Intl.Collator("en", { numeric: true });

export function selectJobSends(
  sends: JobSend[],
  search: string,
  filters: JobWorkFilters,
  sort: RegisterSort<JobWorkSortKey>,
  balances: Record<string, WorkerSendBalanceRecord>,
): JobSend[] {
  const query = search.trim().toLocaleLowerCase();
  return sends
    .filter((send) => {
      return (
        (!filters.workerId || send.workerId === filters.workerId) &&
        (filters.status === "all" ||
          (filters.status === "pending"
            ? !balances[send.id]?.quantities.closed
            : balances[send.id]?.quantities.closed)) &&
        (!query ||
          [
            send.workerName,
            send.number,
            send.lotNo,
            send.ownerName,
            send.denier,
          ].some((value) => value?.toLocaleLowerCase().includes(query)) ||
          send.rows.some((row) =>
            row.colorName?.toLocaleLowerCase().includes(query),
          ))
      );
    })
    .sort((a, b) => {
      let compared;
      if (sort.key === "pendingKg") {
        const aPending = balances[a.id]?.quantities.pendingKg ?? null;
        const bPending = balances[b.id]?.quantities.pendingKg ?? null;
        if (aPending !== bPending && (aPending === null || bPending === null))
          return aPending === null ? 1 : -1;
        compared = (aPending ?? 0) - (bPending ?? 0);
      } else {
        compared = jobSendSortCollator.compare(a[sort.key], b[sort.key]);
      }
      return (
        (sort.direction === "asc" ? compared : -compared) ||
        b.createdAt.localeCompare(a.createdAt) ||
        a.id.localeCompare(b.id)
      );
    });
}
