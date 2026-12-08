import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { api } from "@kataria-syntex/app-core/api";
import {
  createPvcTubeEntry,
  createPvcTubeItem,
  fetchPvcTubeLedger,
  listPvcTubeItems,
  updatePvcTubeEntry,
  updatePvcTubeItem,
} from "@kataria-syntex/app-core/pvc-tubes";
import {
  pvcTubeLedgerPageSchema,
  pvcTubeLedgerSchema,
  pvcTubeOperationLookupSchema,
  type PvcTubeOperationLookup,
} from "@kataria-syntex/shared/pvc-tubes";
import type {
  PvcTubeLedgerCursor,
  PvcTubeLedgerPage,
} from "@kataria-syntex/shared/pvc-tubes-core";

/** Reads and writes for the PVC-tube register (spec.md "Raw yarn, PVC cones and dyeing"). */

export {
  createPvcTubeEntry,
  createPvcTubeItem,
  fetchPvcTubeLedger,
  listPvcTubeItems,
  updatePvcTubeEntry,
  updatePvcTubeItem,
};

/** Rows per ledger page; the server caps a page at 100. */
export const PVC_LEDGER_PAGE_LIMIT = 50;

export type PvcLedgerPageRequest = {
  limit?: number;
  cursor?: PvcTubeLedgerCursor;
};

/**
 * Receipt lookup for one tube-create save. `createdAt` asks the server to
 * resolve an expired intent window; without it a missing receipt simply
 * reads as still unknown.
 */
export async function lookupPvcOperation(
  operationId: string,
  createdAt?: string,
  signal?: AbortSignal,
): Promise<PvcTubeOperationLookup> {
  const query = createdAt ? `?createdAt=${encodeURIComponent(createdAt)}` : "";
  return pvcTubeOperationLookupSchema.parse(
    await api<unknown>(
      `/pvc-tubes/operations/${encodeURIComponent(operationId)}${query}`,
      { signal },
    ),
  );
}

/**
 * One ledger page. The real API answers a paginated page; the demo API
 * still answers the legacy full ledger without pagination fields, and
 * those reads default to no further page.
 */
export function normalizePvcLedgerPage(data: unknown): PvcTubeLedgerPage {
  const page = pvcTubeLedgerPageSchema.safeParse(data);
  if (page.success) return page.data;
  const legacy = pvcTubeLedgerSchema.parse(data);
  return { ...legacy, hasMore: false, nextCursor: null };
}

export async function fetchPvcItemLedgerPage(
  itemId: string,
  request: PvcLedgerPageRequest = {},
  signal?: AbortSignal,
): Promise<PvcTubeLedgerPage> {
  const query = new URLSearchParams({
    limit: String(request.limit ?? PVC_LEDGER_PAGE_LIMIT),
  });
  if (request.cursor) {
    query.set("beforeDate", request.cursor.beforeDate);
    if (request.cursor.beforeCreatedAt)
      query.set("beforeCreatedAt", request.cursor.beforeCreatedAt);
    query.set("beforeId", request.cursor.beforeId);
  }
  const data = await api<unknown>(
    `/pvc-tubes/items/${encodeURIComponent(itemId)}?${query}`,
    { signal },
  );
  return normalizePvcLedgerPage(data);
}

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

/**
 * The supplier ledger, newest page first. Tube items carry no company, so
 * account plus item identify the pages; the newest five pages stay cached.
 */
export function pvcTubeLedgerPageQuery(account: string | null, itemId: string) {
  return infiniteQueryOptions({
    queryKey: ["pvc-tubes", account, "ledger-page", itemId],
    initialPageParam: undefined as PvcTubeLedgerCursor | undefined,
    maxPages: 5,
    queryFn: ({ pageParam, signal }) =>
      fetchPvcItemLedgerPage(
        itemId,
        { limit: PVC_LEDGER_PAGE_LIMIT, cursor: pageParam },
        signal,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}
