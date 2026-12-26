/**
 * Client API helpers for the new Job Work flow, Order rows register, and
 * Tracker endpoints.
 */
import type {
  JobWorkBulkReturn,
  JobWorkLotAssign,
  JobWorkLotStateRecord,
  JobWorkLotsPage,
  JobWorkLotsQuery,
  JobWorkRecordDetail,
  JobWorkRejectItem,
  JobWorkRejectRemove,
  JobWorkReturnCreate,
  JobWorkReturnRecord,
  JobWorkReturnUpdate,
  JobWorkSave,
  JobWorkWorkerSummary,
  NextNumbersPreview,
  OrderRowCursor,
  OrderRowPage,
  OrderRowRegisterQuery,
  PastConesResponse,
  TrackerCursor,
  TrackerQuery,
  TrackerResponse,
} from "@kataria-syntex/shared/job-work-flow";
import type { OperationCursor } from "@kataria-syntex/shared/challan-core";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { api } from "./api";

const companyScope = (company: string) => new URLSearchParams({ company });

export function readNextJobWorkNumbers(
  company: string,
  date?: string,
  signal?: AbortSignal,
) {
  const params = companyScope(company);
  if (date) params.set("date", date);
  return api<NextNumbersPreview>(
    `/job-work/next-numbers?${params.toString()}`,
    { signal },
  );
}

export function readPastCones(
  company: string,
  filters: { denier?: string; worker?: string } = {},
  signal?: AbortSignal,
) {
  const params = companyScope(company);
  if (filters.denier) params.set("denier", filters.denier);
  if (filters.worker) params.set("worker", filters.worker);
  return api<PastConesResponse>(`/job-work/past-cones?${params.toString()}`, {
    signal,
  });
}

export function readJobWorkRecord(
  company: string,
  id: string,
  signal?: AbortSignal,
) {
  return api<JobWorkRecordDetail>(
    `/job-work/records/${encodeURIComponent(id)}?${companyScope(company).toString()}`,
    { signal },
  );
}

export function saveJobWorkRecord(
  body: JobWorkSave,
  id: string | null,
  operation: StockOperationReference,
) {
  return api<{ id: string }>(
    `/job-work/records${id ? `/${encodeURIComponent(id)}` : ""}`,
    { method: id ? "PUT" : "POST", body, operation },
  );
}

export function deleteJobWorkRecord(
  company: string,
  id: string,
  revision: number,
) {
  return api<void>(
    `/job-work/records/${encodeURIComponent(id)}?${companyScope(company).toString()}`,
    { method: "DELETE", body: { revision } },
  );
}

export function listJobWorkLots(
  criteria: Omit<JobWorkLotsQuery, "cursor">,
  cursor?: OperationCursor | { scope: string; date: string; id: string },
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ company: criteria.company });
  if (criteria.ids?.length) params.set("ids", criteria.ids.join(","));
  if (criteria.worker) params.set("worker", criteria.worker);
  if (criteria.state && criteria.state !== "all")
    params.set("state", criteria.state);
  if (criteria.orderLine) params.set("orderLine", criteria.orderLine);
  if (criteria.redyeOf?.length)
    params.set("redyeOf", criteria.redyeOf.join(","));
  if (criteria.unassigned) params.set("unassigned", "1");
  if (criteria.q) params.set("q", criteria.q);
  if (cursor) params.set("cursor", JSON.stringify(cursor));
  return api<JobWorkLotsPage>(`/job-work/lots?${params.toString()}`, {
    signal,
  });
}

export function listJobWorkWorkers(company: string, signal?: AbortSignal) {
  return api<{ workers: JobWorkWorkerSummary[] }>(
    `/job-work/workers?${companyScope(company).toString()}`,
    { signal },
  );
}

export function listJobWorkRejects(company: string, signal?: AbortSignal) {
  return api<{ rejects: JobWorkRejectItem[] }>(
    `/job-work/rejects?${companyScope(company).toString()}`,
    { signal },
  );
}

export function createJobWorkReturn(
  company: string,
  lotId: string,
  input: Omit<JobWorkReturnCreate, "company">,
) {
  return api<{
    return: JobWorkReturnRecord;
    lot: JobWorkLotStateRecord;
  }>(
    `/job-work/lots/${encodeURIComponent(lotId)}/returns?${companyScope(company).toString()}`,
    { method: "POST", body: input },
  );
}

export function createBulkJobWorkReturn(
  company: string,
  input: Omit<JobWorkBulkReturn, "company">,
) {
  return api<{ lots: JobWorkLotStateRecord[] }>(
    `/job-work/returns?${companyScope(company).toString()}`,
    { method: "POST", body: input },
  );
}

export function updateJobWorkReturn(
  company: string,
  returnId: string,
  input: Omit<JobWorkReturnUpdate, "company">,
) {
  return api<{
    return: JobWorkReturnRecord;
    lot: JobWorkLotStateRecord;
  }>(
    `/job-work/returns/${encodeURIComponent(returnId)}?${companyScope(company).toString()}`,
    { method: "PUT", body: input },
  );
}

export function deleteJobWorkReturn(company: string, returnId: string) {
  return api<{ lot: JobWorkLotStateRecord }>(
    `/job-work/returns/${encodeURIComponent(returnId)}?${companyScope(company).toString()}`,
    { method: "DELETE" },
  );
}

export function reopenJobWorkLot(company: string, lotId: string) {
  return api<{ lot: JobWorkLotStateRecord }>(
    `/job-work/lots/${encodeURIComponent(lotId)}/reopen?${companyScope(company).toString()}`,
    { method: "POST" },
  );
}

export function assignJobWorkLot(
  company: string,
  lotId: string,
  input: Omit<JobWorkLotAssign, "company">,
) {
  return api<{ lot: JobWorkLotStateRecord }>(
    `/job-work/lots/${encodeURIComponent(lotId)}/assign?${companyScope(company).toString()}`,
    { method: "POST", body: input },
  );
}

export function removeJobWorkRejects(
  company: string,
  lotId: string,
  input: Omit<JobWorkRejectRemove, "company">,
) {
  return api<{ lot: JobWorkLotStateRecord }>(
    `/job-work/lots/${encodeURIComponent(lotId)}/rejects/remove?${companyScope(company).toString()}`,
    { method: "POST", body: input },
  );
}

export function listOrderRows(
  criteria: Omit<OrderRowRegisterQuery, "cursor">,
  cursor?: OrderRowCursor,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ company: criteria.company });
  if (criteria.ids?.length) params.set("ids", criteria.ids.join(","));
  if (criteria.needs) params.set("needs", criteria.needs);
  if (criteria.party) params.set("party", criteria.party);
  if (criteria.worker) params.set("worker", criteria.worker);
  if (criteria.denier) params.set("denier", criteria.denier);
  if (criteria.color) params.set("color", criteria.color);
  if (criteria.q) params.set("q", criteria.q);
  if (criteria.sort && criteria.sort !== "date")
    params.set("sort", criteria.sort);
  if (criteria.direction && criteria.direction !== "desc")
    params.set("direction", criteria.direction);
  if (cursor) params.set("cursor", JSON.stringify(cursor));
  return api<OrderRowPage>(`/orders/rows?${params.toString()}`, { signal });
}

export function readTracker(
  criteria: Omit<TrackerQuery, "cursor">,
  cursor?: TrackerCursor,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ company: criteria.company });
  if (criteria.tab && criteria.tab !== "orders")
    params.set("tab", criteria.tab);
  if (criteria.party) params.set("party", criteria.party);
  if (criteria.worker) params.set("worker", criteria.worker);
  if (criteria.denier) params.set("denier", criteria.denier);
  if (criteria.color) params.set("color", criteria.color);
  if (criteria.first) params.set("first", criteria.first);
  if (criteria.last) params.set("last", criteria.last);
  if (criteria.q) params.set("q", criteria.q);
  if (criteria.direction !== "desc")
    params.set("direction", criteria.direction);
  if (cursor) params.set("cursor", JSON.stringify(cursor));
  return api<TrackerResponse>(`/tracker?${params.toString()}`, { signal });
}
