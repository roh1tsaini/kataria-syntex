/** How a deleted record reads in the Recycle bin, and how the list pages. */
import type { RecycleItem } from "@kataria-syntex/shared/business";
import type { ChallanRecord } from "@kataria-syntex/shared/challan";
import { NO_CHALLAN_LABEL } from "@kataria-syntex/shared/flow-core";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import type { JobWorkRecord } from "@kataria-syntex/shared/job-work-flow";
import {
  RECYCLE_RETENTION_MS,
  type RecycleBinCriteria,
  type RecycleBinCursor,
  type RecycleBinPage,
} from "@kataria-syntex/shared/recycle-bin";
import { REGISTER_BATCH } from "../lib/register-read";

type Deleted = Pick<RecycleItem, "id" | "deletedAt"> & {
  companyName?: string | null;
};

/** One deleted record with the day it goes for good. */
export function binItem(
  entity: RecycleItem["entity"],
  { id, deletedAt, companyName = null }: Deleted,
  title: string,
  description: string,
): RecycleItem {
  return {
    entity,
    id,
    title,
    description,
    companyName,
    deletedAt,
    purgeAt: new Date(
      Date.parse(deletedAt) + RECYCLE_RETENTION_MS,
    ).toISOString(),
  };
}

export const challanBinItem = (
  deleted: Omit<Deleted, "id">,
  record: ChallanRecord,
) =>
  binItem(
    "challan",
    { ...deleted, id: record.id },
    `${record.challanNo} · ${record.partyName}`,
    `${fmtDay(record.date)} · ${fmtKg(record.totalNetKg)} kg`,
  );

export const jobWorkBinItem = (
  deleted: Omit<Deleted, "id">,
  record: JobWorkRecord,
) =>
  binItem(
    "job_work",
    { ...deleted, id: record.id },
    `${record.challanNo ?? NO_CHALLAN_LABEL} · ${record.jobWorkerName}`,
    fmtDay(record.date) +
      (record.totalNetKg === null ? "" : ` · ${fmtKg(record.totalNetKg)} kg`),
  );

/** Plain code order, as the database sorts, so pages meet without a gap. */
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const sortValue = (
  item: RecycleItem,
  sort: RecycleBinCriteria["sort"],
): string => (sort === "title" ? item.title.toLowerCase() : item[sort]);

export function compareRecycleItems(
  a: RecycleItem,
  b: RecycleItem,
  { sort, direction }: Pick<RecycleBinCriteria, "sort" | "direction">,
): number {
  const compared = compareText(sortValue(a, sort), sortValue(b, sort));
  return (
    (direction === "asc" ? compared : -compared) ||
    compareText(b.deletedAt, a.deletedAt) ||
    compareText(a.id, b.id)
  );
}

/** One page of the items past the cursor, with the cursors either side. */
export function recycleBinPage(
  found: readonly RecycleItem[],
  summary: RecycleBinPage["summary"],
  criteria: RecycleBinCriteria,
  scope: string,
  cursor?: RecycleBinCursor,
): RecycleBinPage {
  const sorted = [...found].sort((a, b) => compareRecycleItems(a, b, criteria));
  const reverse = cursor?.edge === "prev";
  const hasMore = sorted.length > REGISTER_BATCH;
  const items = reverse
    ? sorted.slice(-REGISTER_BATCH)
    : sorted.slice(0, REGISTER_BATCH);
  const cursorAt = (
    item: RecycleItem | undefined,
    edge?: "prev",
  ): RecycleBinCursor | null =>
    item
      ? {
          scope,
          entity: item.entity,
          id: item.id,
          deletedAt: item.deletedAt,
          ...(criteria.sort === "deletedAt"
            ? {}
            : { value: sortValue(item, criteria.sort) }),
          ...(edge ? { edge } : {}),
        }
      : null;
  return {
    items,
    summary,
    nextCursor: reverse || hasMore ? cursorAt(items.at(-1)) : null,
    prevCursor: (reverse ? hasMore : cursor)
      ? cursorAt(items[0], "prev")
      : null,
  };
}
