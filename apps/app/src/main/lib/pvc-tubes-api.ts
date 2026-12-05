import { queryOptions } from "@tanstack/react-query";
import {
  createPvcTubeEntry,
  createPvcTubeItem,
  fetchPvcTubeLedger,
  listPvcTubeItems,
  updatePvcTubeEntry,
  updatePvcTubeItem,
} from "@kataria-syntex/app-core/pvc-tubes";

/** Reads and writes for the PVC-tube register (spec.md "Raw yarn, PVC cones and dyeing"). */

export {
  createPvcTubeEntry,
  createPvcTubeItem,
  fetchPvcTubeLedger,
  listPvcTubeItems,
  updatePvcTubeEntry,
  updatePvcTubeItem,
};

export function pvcTubeItemsQuery(account: string | null) {
  return queryOptions({
    queryKey: ["pvc-tubes", account, "items"],
    queryFn: ({ signal }) => listPvcTubeItems(signal),
  });
}

export function pvcTubeLedgerQuery(account: string | null, itemId: string) {
  return queryOptions({
    queryKey: ["pvc-tubes", account, "ledger", itemId],
    queryFn: ({ signal }) => fetchPvcTubeLedger(itemId, signal),
  });
}
