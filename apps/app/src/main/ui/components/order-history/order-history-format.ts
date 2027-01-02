/** What happened to an order, as the rows of its History table. */
import { fmtInt } from "@kataria-syntex/shared/format";
import { roundKg } from "@kataria-syntex/shared/weight";
import { NO_CHALLAN_LABEL } from "@kataria-syntex/shared/flow-core";
import type { JobWorkLotStateRecord } from "@kataria-syntex/shared/job-work-flow";
import type {
  OrderLinkedRecord,
  OrderStatus,
} from "@kataria-syntex/shared/orders-core";

export type HistoryOrder = {
  id: string;
  date: string;
  status: OrderStatus;
  targetCones: number | null;
  targetKg: number | null;
  colorName?: string | null;
  jobWorkerName?: string | null;
};

/** What is still to deliver. Blank once closed, or without a target. */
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

export type HistoryTableRow = {
  id: string;
  /** The order of things that happened on one day. */
  rank: number;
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

const sameName = (a: string, b: string | null | undefined) =>
  a.trim().toLowerCase() === (b ?? "").trim().toLowerCase();

const joinNote = (parts: readonly (string | null | false | undefined)[]) =>
  parts.flatMap((part) => (part && part.trim()) || []).join(" · ");

const lotText = (lotNo: string) =>
  lotNo.trim() ? `Lot ${lotNo.trim()}` : "Lot";

/** How much of a lot shared by several orders is for this one. */
function shareNote(orderId: string, lot: JobWorkLotStateRecord): string | null {
  if (lot.allocations.length <= 1) return null;
  const cones = lot.allocations.find((item) => item.orderId === orderId)?.cones;
  if (cones === null || cones === undefined) return "Shared lot";
  return lot.sentCones !== null
    ? `${fmtInt(cones)} of ${fmtInt(lot.sentCones)} cones`
    : `${fmtInt(cones)} ${cones === 1 ? "cone" : "cones"}`;
}

/**
 * The rows, oldest first. A linked record without a row of its own still gets
 * one, so each can be opened from here.
 */
export function buildOrderHistoryRows({
  order,
  lots,
  deliveries,
  linkedRecords,
}: {
  order: HistoryOrder;
  /** The order's lots and the lots re-dyed from them. */
  lots: readonly JobWorkLotStateRecord[];
  deliveries: readonly HistoryDeliveryItem[];
  linkedRecords: readonly OrderLinkedRecord[];
}): HistoryTableRow[] {
  const cancelled = order.status === "cancelled";
  const rows: HistoryTableRow[] = [
    {
      id: order.id,
      rank: 0,
      date: order.date,
      what: "Ordered",
      recordLabel: "",
      href: null,
      cones: cancelled ? null : order.targetCones,
      weightKg: cancelled ? null : order.targetKg,
      note: "",
    },
  ];
  const shown = new Set<string>();
  /** Named only when it is not the order's own job worker. */
  const otherWorker = (name: string) =>
    !sameName(name, order.jobWorkerName) && name;
  const jobWorkHref = (id: string) =>
    `/job-work?task=view:${encodeURIComponent(id)}`;
  const challanHref = (id: string) =>
    `/challans?task=view:${encodeURIComponent(id)}`;

  for (const lot of lots) {
    shown.add(lot.recordId);
    const challanNo = lot.makeChallan ? lot.challanNo?.trim() : "";
    const lotNote = challanNo && lot.lotNo.trim() && lotText(lot.lotNo);
    const worker = otherWorker(lot.jobWorkerName);
    const color =
      lot.colorId && !sameName(lot.colorLabel, order.colorName)
        ? lot.colorLabel
        : null;
    const add = (
      row: Pick<HistoryTableRow, "rank" | "date" | "what" | "cones"> & {
        weightKg?: number | null;
        danger?: boolean;
        id?: string;
      },
      ...notes: Parameters<typeof joinNote>[0]
    ) =>
      rows.push({
        id: lot.id,
        weightKg: null,
        ...row,
        recordLabel: challanNo || lotText(lot.lotNo),
        href: jobWorkHref(lot.recordId),
        note: joinNote(notes),
      });

    const sent = {
      date: lot.date,
      cones: lot.sentCones,
      weightKg: lot.sentKg,
    };
    if (lot.isRedye)
      add(
        { rank: 5, what: "Sent for re-dyeing", ...sent },
        lotNote,
        lot.redyeOf.length > 0 &&
          `From ${lot.redyeOf.map((item) => `Lot ${item.lotNo}`).join(", ")}`,
        worker,
        color,
      );
    else
      add(
        { rank: 1, what: "Sent", ...sent },
        lotNote,
        worker,
        shareNote(order.id, lot),
        color,
      );

    const returns = lot.returns ?? [];
    for (const { id, date, cones, kg, note, ...rejected } of returns) {
      add(
        {
          id,
          rank: 2,
          date,
          what: "Returned",
          cones:
            cones === null ? null : Math.max(0, cones - rejected.rejectedCones),
          weightKg:
            kg === null ? null : roundKg(Math.max(0, kg - rejected.rejectedKg)),
        },
        cones === null && kg === null && "Not counted",
        lotNote,
        worker,
        note,
      );
      if (rejected.rejectedCones > 0)
        add(
          {
            id,
            rank: 3,
            date,
            what: "Rejected",
            cones: rejected.rejectedCones,
            weightKg: rejected.rejectedKg || null,
            danger: true,
          },
          lotNote,
          worker,
        );
    }

    /** The day of a loss or a removal is not kept; it follows the returns. */
    const settled = returns.at(-1)?.date ?? lot.date;
    if (lot.lostCones > 0 || lot.lostKg > 0)
      add(
        {
          rank: 4,
          date: settled,
          what: "Lost",
          cones: lot.lostCones || null,
          weightKg: lot.lostKg || null,
          danger: true,
        },
        lotNote,
        worker,
      );
    if (lot.rejectsRemovedCones > 0)
      add(
        {
          rank: 6,
          date: settled,
          what: "Rejects removed",
          cones: lot.rejectsRemovedCones,
        },
        lotNote,
        worker,
      );
  }

  for (const delivery of deliveries) {
    shown.add(delivery.challanId);
    rows.push({
      id: delivery.challanId,
      rank: 7,
      date: delivery.date,
      what: "Delivered",
      recordLabel: delivery.challanNo,
      href: challanHref(delivery.challanId),
      cones: delivery.cones,
      weightKg: delivery.netKg,
      note: "",
    });
  }

  for (const record of linkedRecords) {
    if (shown.has(record.id)) continue;
    const sent = record.kind === "job_work";
    rows.push({
      id: record.id,
      rank: sent ? 1 : 7,
      date: record.date,
      what: sent ? "Sent" : "Delivered",
      recordLabel: record.number || (sent ? NO_CHALLAN_LABEL : "Challan"),
      href: sent ? jobWorkHref(record.id) : challanHref(record.id),
      // Its totals may cover other orders too.
      cones: null,
      weightKg: null,
      note: joinNote([sent && otherWorker(record.partyName)]),
    });
  }

  return rows.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.rank - b.rank ||
      a.id.localeCompare(b.id),
  );
}
