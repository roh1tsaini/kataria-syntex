/**
 * Pure formatting, totals and history-building helpers for orders.
 * Unknown counts stay "Not counted" (never zero or a warning).
 */
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { roundKg } from "@kataria-syntex/shared/weight";
import {
  NO_CHALLAN_LABEL,
  type OrderRowStage,
} from "@kataria-syntex/shared/flow-core";
import type { JobWorkLotStateRecord } from "@kataria-syntex/shared/job-work-flow";
import type { OrderLinkedRecord } from "@kataria-syntex/shared/orders-core";

export const NOT_COUNTED_LABEL = "Not counted";

export type OrderHistoryRow = {
  id: string;
  date: string;
  denier: string;
  colorId: string | null;
  colorName: string | null;
  jobWorkerName?: string | null;
  orderedCones: number | null;
  orderedKg: number | null;
  sentCones: number;
  sentKg: number;
  goodCones: number;
  goodKg: number;
  rejectedOpenCones: number;
  lostCones: number;
  lostKg: number;
  deliveredCones: number;
  deliveredKg: number;
  leftCones: number | null;
  leftKg: number | null;
  weightDiffKg: number | null;
  counted: boolean;
  hasReturn: boolean;
  stage: OrderRowStage;
};

/** Remaining undelivered quantity for an order (null when finished, cancelled or untargeted). */
export function computeOrderRowLeft(
  status: string,
  targetCones: number | null,
  targetKg: number | null,
  deliveredCones: number,
  deliveredKg: number,
): { leftCones: number | null; leftKg: number | null } {
  const isClosed = status === "cancelled" || status === "completed";
  return {
    leftCones:
      isClosed || targetCones === null
        ? null
        : Math.max(0, Math.round(targetCones - deliveredCones)),
    leftKg:
      isClosed || targetKg === null
        ? null
        : roundKg(Math.max(0, targetKg - deliveredKg)),
  };
}

export type HistoryEventKind =
  "order" | "send" | "return" | "reject" | "redye" | "lost" | "delivery";

export type HistoryTableRow = {
  id: string;
  kind: HistoryEventKind;
  orderRank: number;
  date: string;
  what: string;
  recordLabel: string;
  href: string | null;
  cones: number | null;
  weightKg: number | null;
  note: string;
  danger?: boolean;
};

export type HistoryDeliveryItem = {
  challanId: string;
  challanNo: string;
  date: string;
  cones: number | null;
  netKg: number;
};

function sameName(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const left = a?.trim().toLowerCase() ?? "";
  const right = b?.trim().toLowerCase() ?? "";
  return Boolean(left && right && left === right);
}

function lotText(lot: Pick<JobWorkLotStateRecord, "lotNo">): string {
  return lot.lotNo.trim() ? `Lot ${lot.lotNo.trim()}` : "Lot";
}

function jobWorkRecordRef(
  lot: Pick<JobWorkLotStateRecord, "lotNo" | "makeChallan" | "challanNo">,
): { label: string; extraLotNote: string | null } {
  const lotLabel = lotText(lot);
  if (lot.makeChallan && lot.challanNo?.trim()) {
    return {
      label: lot.challanNo.trim(),
      extraLotNote: lot.lotNo.trim() ? lotLabel : null,
    };
  }
  return {
    label: lotLabel,
    extraLotNote: null,
  };
}

function shareNoteForLot(
  orderId: string,
  lot: Pick<JobWorkLotStateRecord, "allocations" | "sentCones">,
): string | null {
  if (lot.allocations.length <= 1) return null;
  const matching = lot.allocations.find((alloc) => alloc.orderId === orderId);
  if (matching?.cones !== null && matching?.cones !== undefined) {
    return lot.sentCones !== null
      ? `${fmtInt(matching.cones)} of ${fmtInt(lot.sentCones)} cones`
      : `${fmtInt(matching.cones)} ${matching.cones === 1 ? "cone" : "cones"}`;
  }
  return "Shared lot";
}

function workerNote(
  eventWorker: string | null | undefined,
  orderWorker: string | null | undefined,
): string | null {
  const name = eventWorker?.trim() ?? "";
  if (!name || sameName(name, orderWorker)) return null;
  return name;
}

function joinNote(
  parts: readonly (string | null | undefined | false)[],
): string {
  return parts
    .map((part) => (part ? part.trim() : ""))
    .filter(Boolean)
    .join(" · ");
}

/**
 * Builds the chronological history table rows for an order, oldest first:
 * Ordered, Sent, Returned, Rejected, Sent for re-dyeing, Lost, Rejects
 * removed and Delivered. Every linked record is reachable from at least one row.
 */
export function buildOrderHistoryRows(params: {
  row: OrderHistoryRow;
  lots: readonly JobWorkLotStateRecord[];
  forwardRedyes: readonly JobWorkLotStateRecord[];
  deliveries: readonly HistoryDeliveryItem[];
  linkedRecords?: readonly OrderLinkedRecord[];
}): HistoryTableRow[] {
  const { row, lots, forwardRedyes, deliveries, linkedRecords = [] } = params;
  const events: HistoryTableRow[] = [];
  const linkedRecordIds = new Set<string>();

  events.push({
    id: `order:${row.id}`,
    kind: "order",
    orderRank: 0,
    date: row.date,
    what: "Ordered",
    recordLabel: "",
    href: null,
    cones: row.orderedCones,
    weightKg: row.orderedKg && row.orderedKg > 0 ? row.orderedKg : null,
    note: "",
  });

  const seenLotIds = new Set<string>();
  const allLots: JobWorkLotStateRecord[] = [];
  for (const lot of [...lots, ...forwardRedyes]) {
    if (seenLotIds.has(lot.id)) continue;
    seenLotIds.add(lot.id);
    allLots.push(lot);
  }

  for (const lot of allLots) {
    const ref = jobWorkRecordRef(lot);
    const href = `/job-work?task=view:${encodeURIComponent(lot.recordId)}`;
    linkedRecordIds.add(lot.recordId);
    const diffWorker = workerNote(lot.jobWorkerName, row.jobWorkerName);
    const shareNote = shareNoteForLot(row.id, lot);
    const colorNote =
      lot.colorId &&
      lot.colorLabel.trim() &&
      !sameName(lot.colorLabel, row.colorName)
        ? lot.colorLabel.trim()
        : null;

    if (lot.isRedye) {
      const fromText = lot.redyeOf.length
        ? `From ${lot.redyeOf.map((item) => `Lot ${item.lotNo}`).join(", ")}`
        : null;
      events.push({
        id: `redye:${lot.id}`,
        kind: "redye",
        orderRank: 3,
        date: lot.date,
        what: "Sent for re-dyeing",
        recordLabel: ref.label,
        href,
        cones: lot.sentCones,
        weightKg: lot.sentKg && lot.sentKg > 0 ? lot.sentKg : null,
        note: joinNote([ref.extraLotNote, fromText, diffWorker, colorNote]),
      });
    } else {
      events.push({
        id: `send:${lot.id}`,
        kind: "send",
        orderRank: 1,
        date: lot.date,
        what: "Sent",
        recordLabel: ref.label,
        href,
        cones: lot.sentCones,
        weightKg: lot.sentKg && lot.sentKg > 0 ? lot.sentKg : null,
        note: joinNote([ref.extraLotNote, diffWorker, shareNote, colorNote]),
      });
    }

    const returns = lot.returns ?? [];
    for (const ret of returns) {
      const uncounted = ret.cones === null && ret.kg === null;
      const goodCones =
        ret.cones !== null ? Math.max(0, ret.cones - ret.rejectedCones) : null;
      const goodKg =
        ret.kg !== null ? roundKg(Math.max(0, ret.kg - ret.rejectedKg)) : null;

      events.push({
        id: `return:${ret.id}`,
        kind: "return",
        orderRank: 2,
        date: ret.date,
        what: "Returned",
        recordLabel: ref.label,
        href,
        cones: uncounted ? null : goodCones,
        weightKg: uncounted ? null : goodKg && goodKg > 0 ? goodKg : null,
        note: joinNote([
          uncounted ? NOT_COUNTED_LABEL : null,
          ref.extraLotNote,
          diffWorker,
          ret.note,
        ]),
      });

      if (ret.rejectedCones > 0) {
        events.push({
          id: `reject:${ret.id}`,
          kind: "reject",
          orderRank: 2.2,
          date: ret.date,
          what: "Rejected",
          recordLabel: ref.label,
          href,
          cones: ret.rejectedCones,
          weightKg: ret.rejectedKg > 0 ? ret.rejectedKg : null,
          note: joinNote([ref.extraLotNote, diffWorker]),
          danger: true,
        });
      }
    }

    if (lot.lostCones > 0 || lot.lostKg > 0) {
      const lastDate =
        returns.length > 0
          ? (returns.at(-1)?.date ?? lot.date)
          : (lot.closedAt?.slice(0, 10) ?? lot.date);
      events.push({
        id: `lost:${lot.id}`,
        kind: "lost",
        orderRank: 2.5,
        date: lastDate,
        what: "Lost",
        recordLabel: ref.label,
        href,
        cones: lot.lostCones > 0 ? lot.lostCones : null,
        weightKg: lot.lostKg > 0 ? lot.lostKg : null,
        note: joinNote([ref.extraLotNote, diffWorker]),
        danger: true,
      });
    }

    if (lot.rejectsRemovedCones > 0) {
      events.push({
        id: `reject-removed:${lot.id}`,
        kind: "reject",
        orderRank: 4,
        date: lot.closedAt?.slice(0, 10) ?? lot.date,
        what: "Rejects removed",
        recordLabel: ref.label,
        href,
        cones: lot.rejectsRemovedCones,
        weightKg: null,
        note: joinNote([
          ref.extraLotNote,
          "Removed from reject list",
          diffWorker,
        ]),
      });
    }
  }

  for (const delivery of deliveries) {
    linkedRecordIds.add(delivery.challanId);
    events.push({
      id: `delivery:${delivery.challanId}`,
      kind: "delivery",
      orderRank: 5,
      date: delivery.date,
      what: "Delivered",
      recordLabel: delivery.challanNo,
      href: `/challans?task=view:${encodeURIComponent(delivery.challanId)}`,
      cones: delivery.cones,
      weightKg: delivery.netKg > 0 ? delivery.netKg : null,
      note: "",
    });
  }

  // Ensure every linked record stays reachable even when lot or challan detail
  // was not returned (or the viewer lacks detail access on one side).
  for (const record of linkedRecords) {
    if (linkedRecordIds.has(record.id)) continue;
    linkedRecordIds.add(record.id);
    const isJobWork = record.kind === "job_work";
    events.push({
      id: `linked:${record.kind}:${record.id}`,
      kind: isJobWork ? "send" : "delivery",
      orderRank: isJobWork ? 1 : 5,
      date: record.date,
      what: isJobWork ? "Sent" : "Delivered",
      recordLabel: record.number || (isJobWork ? NO_CHALLAN_LABEL : "Challan"),
      href: isJobWork
        ? `/job-work?task=view:${encodeURIComponent(record.id)}`
        : `/challans?task=view:${encodeURIComponent(record.id)}`,
      cones: record.cones !== null && record.cones > 0 ? record.cones : null,
      weightKg: record.netKg > 0 ? record.netKg : null,
      note: isJobWork
        ? (workerNote(record.partyName, row.jobWorkerName) ?? "")
        : "",
    });
  }

  return events.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.orderRank - b.orderRank ||
      a.id.localeCompare(b.id),
  );
}
