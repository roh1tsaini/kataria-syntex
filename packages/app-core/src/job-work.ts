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
      const pending = !balances[send.id]?.quantities.closed;
      return (
        (!filters.workerId || send.workerId === filters.workerId) &&
        (filters.status === "all" ||
          (filters.status === "pending" ? pending : !pending)) &&
        (!query ||
          [
            send.workerName,
            send.number,
            send.lotNo,
            send.ownerName,
            send.denier,
            ...send.rows.map((row) => row.colorName),
          ].some((value) => value?.toLocaleLowerCase().includes(query)))
      );
    })
    .sort((a, b) => {
      const aPending = balances[a.id]?.quantities.pendingKg ?? null;
      const bPending = balances[b.id]?.quantities.pendingKg ?? null;
      if (
        sort.key === "pendingKg" &&
        (aPending === null || bPending === null)
      ) {
        if (aPending !== bPending) return aPending === null ? 1 : -1;
      }
      const compared =
        sort.key === "pendingKg"
          ? (aPending ?? 0) - (bPending ?? 0)
          : a[sort.key].localeCompare(b[sort.key], "en", { numeric: true });
      return (
        (sort.direction === "asc" ? compared : -compared) ||
        b.createdAt.localeCompare(a.createdAt) ||
        a.id.localeCompare(b.id)
      );
    });
}
