import type {
  PvcTubeEntryInput,
  PvcTubeEntrySave,
  PvcTubeItemInput,
  PvcTubeItemSave,
  PvcTubeItemsResponse,
  PvcTubeLedgerResponse,
} from "@kataria-syntex/shared/pvc-tubes";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { api } from "./api";

export function listPvcTubeItems(signal?: AbortSignal) {
  return api<PvcTubeItemsResponse>("/pvc-tubes/items", { signal });
}

export function fetchPvcTubeLedger(itemId: string, signal?: AbortSignal) {
  return api<PvcTubeLedgerResponse>(
    `/pvc-tubes/items/${encodeURIComponent(itemId)}`,
    { signal },
  );
}

/** A new tube: the operation reference makes a retried save land once. */
export function createPvcTubeItem(
  input: PvcTubeItemInput,
  operation: StockOperationReference,
) {
  return api<PvcTubeItemSave>("/pvc-tubes/items", {
    method: "POST",
    body: input,
    operation,
  });
}

export function updatePvcTubeItem(itemId: string, input: PvcTubeItemInput) {
  return api<PvcTubeItemSave>(
    `/pvc-tubes/items/${encodeURIComponent(itemId)}`,
    {
      method: "PUT",
      body: input,
    },
  );
}

export function createPvcTubeEntry(
  input: PvcTubeEntryInput,
  operation: StockOperationReference,
) {
  return api<PvcTubeEntrySave>(
    `/pvc-tubes/items/${encodeURIComponent(input.itemId)}/entries`,
    { method: "POST", body: input, operation },
  );
}

export function updatePvcTubeEntry(entryId: string, input: PvcTubeEntryInput) {
  return api<PvcTubeEntrySave>(
    `/pvc-tubes/entries/${encodeURIComponent(entryId)}`,
    { method: "PUT", body: input },
  );
}
