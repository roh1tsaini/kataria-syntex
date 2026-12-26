/**
 * Pure formatting and story-building helpers for Tracker.
 * Unknown counts stay "Not counted" (never zero or a warning).
 */
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { roundKg } from "@kataria-syntex/shared/weight";
import {
  NO_CHALLAN_LABEL,
  UNCOUNTED_RETURN_LABEL,
} from "@kataria-syntex/shared/flow-core";
import type {
  JobWorkLotStateRecord,
  JobWorkWorkerSummary,
  TrackerEntry,
} from "@kataria-syntex/shared/job-work-flow";

export const NOT_COUNTED_LABEL = "Not counted";
const EMPTY_DASH = "-";

export type TrackerQtyDisplay = {
  primary: string;
  secondary: string | null;
  muted: boolean;
};

/**
 * Formats one Tracker count cell: cones first, kg second and quieter.
 * Never prints an unknown value as zero or a warning.
 */
export function formatTrackerQty(
  cones: number | null | undefined,
  kg: number | null | undefined,
  options?: {
    uncounted?: boolean;
    zeroAsDash?: boolean;
    emptyLabel?: string;
  },
): TrackerQtyDisplay {
  const hasCones = cones !== null && cones !== undefined;
  const hasKg = kg !== null && kg !== undefined && (!hasCones || kg !== 0);

  if (!hasCones && !hasKg) {
    if (options?.uncounted) {
      return { primary: NOT_COUNTED_LABEL, secondary: null, muted: true };
    }
    return {
      primary: options?.emptyLabel ?? EMPTY_DASH,
      secondary: null,
      muted: true,
    };
  }

  if (
    hasCones &&
    cones === 0 &&
    (kg === null || kg === undefined || kg === 0)
  ) {
    if (options?.uncounted) {
      return { primary: NOT_COUNTED_LABEL, secondary: null, muted: true };
    }
    if (options?.zeroAsDash) {
      return { primary: EMPTY_DASH, secondary: null, muted: true };
    }
  }

  // Zero cones beside a real weight means the quantity is only known in kg.
  if (hasCones && !(cones === 0 && hasKg)) {
    return {
      primary: fmtInt(cones),
      secondary:
        kg !== null && kg !== undefined && kg > 0 ? `${fmtKg(kg)} kg` : null,
      muted: false,
    };
  }

  return {
    primary: `${fmtKg(kg ?? 0)} kg`,
    secondary: null,
    muted: false,
  };
}

/**
 * Formats "Good" quantity while respecting uncounted returns honestly:
 * - No returns yet and nothing sent: "-"
 * - Return happened without counting: "Not counted" (or known count + quiet note)
 * - Otherwise cones primary, kg secondary.
 */
export function formatTrackerGood(entry: TrackerEntry): TrackerQtyDisplay {
  const hasSent =
    (entry.sentCones !== null && entry.sentCones > 0) ||
    (entry.sentKg !== null && entry.sentKg > 0);
  if (!entry.counted) {
    if (
      (entry.goodCones === null || entry.goodCones === 0) &&
      (entry.goodKg === null || entry.goodKg === 0)
    ) {
      return { primary: NOT_COUNTED_LABEL, secondary: null, muted: true };
    }
    return {
      primary:
        entry.goodCones !== null
          ? fmtInt(entry.goodCones)
          : `${fmtKg(entry.goodKg ?? 0)} kg`,
      secondary: NOT_COUNTED_LABEL,
      muted: false,
    };
  }
  if (!hasSent && (entry.goodCones ?? 0) === 0 && (entry.goodKg ?? 0) === 0) {
    return { primary: EMPTY_DASH, secondary: null, muted: true };
  }
  return formatTrackerQty(entry.goodCones, entry.goodKg);
}

/** Weight difference (sent kg minus returned kg), a dash until both are weighed. */
export function formatWeightDiff(diffKg: number | null | undefined): {
  text: string;
  muted: boolean;
} {
  return diffKg === null || diffKg === undefined
    ? { text: EMPTY_DASH, muted: true }
    : { text: `${fmtKg(diffKg)} kg`, muted: false };
}

/** Party and order title for an order row, or Lot label for yarn without an order. */
export function trackerRowTitle(entry: TrackerEntry): string {
  if (entry.kind === "no_order_lot") {
    const lot = entry.lotNo?.trim();
    return lot ? `No order · Lot ${lot}` : "No order";
  }
  const party = entry.partyName?.trim() || "Unknown party";
  const ref = entry.refNo.trim();
  return ref ? `${party} · ${ref}` : party;
}

/** Denier and optional color (blank color stays omitted, never "Undyed"). */
export function trackerRowSubtitle(entry: TrackerEntry): string {
  const parts: string[] = [];
  if (entry.denier.trim()) parts.push(entry.denier.trim());
  const color = entry.colorId ? entry.colorName?.trim() : "";
  if (color) parts.push(color);
  if (entry.kind === "no_order_lot" && entry.jobWorkerName?.trim()) {
    parts.push(entry.jobWorkerName.trim());
  }
  return parts.join(" · ");
}

/**
 * Honest weight difference for a job worker summary when the endpoint does not
 * yet supply `weightDiffKg`: only computed when every lot is closed, counted,
 * and both sent and returned weights exist.
 */
export function workerWeightDiffKg(
  worker: JobWorkWorkerSummary,
): number | null {
  if (worker.uncountedLots > 0) return null;
  if (worker.pendingCones > 0 || worker.pendingKg > 0) return null;
  const returnedKg = roundKg(worker.goodKg + worker.rejectedKg);
  if (worker.sentKg <= 0 || returnedKg <= 0) return null;
  return roundKg(worker.sentKg - returnedKg);
}

/** Plain inline summary of active needs / stage for a row. */
export function trackerRowHint(entry: TrackerEntry): string | null {
  if (entry.stage === "cancelled") return "Cancelled";
  if (entry.stage === "finished") return "Finished";
  if (!entry.counted) return NOT_COUNTED_LABEL;
  if (entry.kind === "no_order_lot") return "Without an order";
  return null;
}

export type StoryLink = {
  label: string;
  to: string;
};

export type StoryEventKind =
  "order" | "send" | "return" | "redye" | "reject" | "delivery";

export type StoryEvent = {
  id: string;
  kind: StoryEventKind;
  orderRank: number;
  date: string;
  title: string;
  detail: string;
  sub: string | null;
  rejectedText: string | null;
  lostText: string | null;
  links: StoryLink[];
};

export type StoryDeliveryItem = {
  challanId: string;
  challanNo: string;
  date: string;
  cones: number | null;
  netKg: number;
};

function formatPairText(
  cones: number | null | undefined,
  kg: number | null | undefined,
): string | null {
  const parts: string[] = [];
  if (cones !== null && cones !== undefined) {
    parts.push(`${fmtInt(cones)} ${cones === 1 ? "cone" : "cones"}`);
  }
  if (kg !== null && kg !== undefined && kg > 0) {
    parts.push(`${fmtKg(kg)} kg`);
  }
  return parts.length ? parts.join(" · ") : null;
}

function lotLinkLabel(lot: Pick<JobWorkLotStateRecord, "lotNo">): string {
  return lot.lotNo.trim() ? `Lot ${lot.lotNo.trim()}` : "Lot";
}

function challanRef(
  lot: Pick<JobWorkLotStateRecord, "makeChallan" | "challanNo">,
): string {
  return lot.makeChallan && lot.challanNo ? lot.challanNo : NO_CHALLAN_LABEL;
}

/**
 * Builds the chronological story of a Tracker entry across order, sends,
 * returns, rejects, re-dyeing and deliveries.
 */
export function buildStoryEvents(params: {
  entry: TrackerEntry;
  lots: readonly JobWorkLotStateRecord[];
  forwardRedyes: readonly JobWorkLotStateRecord[];
  deliveries: readonly StoryDeliveryItem[];
}): StoryEvent[] {
  const { entry, lots, forwardRedyes, deliveries } = params;
  const events: StoryEvent[] = [];

  if (entry.kind === "order_row") {
    const qty = formatPairText(entry.orderedCones, entry.orderedKg);
    events.push({
      id: `order:${entry.id}`,
      kind: "order",
      orderRank: 0,
      date: entry.date,
      title: `Ordered · ${entry.refNo}`,
      detail: qty ?? "No quantity entered",
      sub: entry.partyName ? entry.partyName : null,
      rejectedText: null,
      lostText: null,
      links: entry.orderId
        ? [
            {
              label: `Open ${entry.refNo}`,
              to: `/orders?task=detail:${encodeURIComponent(entry.orderId)}`,
            },
          ]
        : [],
    });
  }

  const seenLotIds = new Set<string>();
  const allLots: JobWorkLotStateRecord[] = [];
  for (const lot of [...lots, ...forwardRedyes]) {
    if (seenLotIds.has(lot.id)) continue;
    seenLotIds.add(lot.id);
    allLots.push(lot);
  }

  for (const lot of allLots) {
    const lotLabel = lotLinkLabel(lot);
    const refLabel = challanRef(lot);
    const color = lot.colorId ? lot.colorLabel.trim() : "";
    const lotQty =
      formatPairText(lot.sentCones, lot.sentKg) ?? NOT_COUNTED_LABEL;
    const isShared = lot.allocations.length > 1;
    const matchingAlloc =
      entry.kind === "order_row"
        ? lot.allocations.find((alloc) => alloc.orderLineId === entry.id)
        : undefined;
    const shareNote =
      isShared &&
      matchingAlloc?.cones !== null &&
      matchingAlloc?.cones !== undefined
        ? `Share for this row: ${fmtInt(matchingAlloc.cones)} ${matchingAlloc.cones === 1 ? "cone" : "cones"} of ${lot.sentCones !== null ? fmtInt(lot.sentCones) : "?"}`
        : isShared
          ? "Shared lot across multiple order rows"
          : null;

    if (lot.isRedye) {
      const fromText = lot.redyeOf.length
        ? `From ${lot.redyeOf.map((ref) => `Lot ${ref.lotNo} (${fmtInt(ref.cones)})`).join(", ")}`
        : null;
      events.push({
        id: `redye:${lot.id}`,
        kind: "redye",
        orderRank: 3,
        date: lot.date,
        title: `Sent for re-dyeing · ${lotLabel}`,
        detail: `${lotQty} · ${lot.jobWorkerName}`,
        sub:
          [fromText, color || null, refLabel].filter(Boolean).join(" · ") ||
          null,
        rejectedText: null,
        lostText: null,
        links: [
          {
            label: `${lotLabel} · ${refLabel}`,
            to: `/job-work?task=view:${encodeURIComponent(lot.recordId)}`,
          },
        ],
      });
    } else {
      events.push({
        id: `send:${lot.id}`,
        kind: "send",
        orderRank: 1,
        date: lot.date,
        title: `Sent to job work · ${lotLabel}`,
        detail: `${lotQty} · ${lot.jobWorkerName}`,
        sub:
          [refLabel, color || null, shareNote].filter(Boolean).join(" · ") ||
          null,
        rejectedText: null,
        lostText: null,
        links: [
          {
            label: `${lotLabel} · ${refLabel}`,
            to: `/job-work?task=view:${encodeURIComponent(lot.recordId)}`,
          },
        ],
      });
    }

    const returns = lot.returns ?? [];
    for (const ret of returns) {
      const uncounted = ret.cones === null && ret.kg === null;
      const goodCones =
        ret.cones !== null ? Math.max(0, ret.cones - ret.rejectedCones) : null;
      const goodKg =
        ret.kg !== null ? roundKg(Math.max(0, ret.kg - ret.rejectedKg)) : null;
      const goodText = uncounted
        ? UNCOUNTED_RETURN_LABEL
        : (formatPairText(goodCones, goodKg) ?? "0 cones");
      const rejectedText =
        ret.rejectedCones > 0
          ? `${fmtInt(ret.rejectedCones)} rejected${ret.rejectedKg > 0 ? ` (${fmtKg(ret.rejectedKg)} kg)` : ""}`
          : null;
      events.push({
        id: `return:${ret.id}`,
        kind: "return",
        orderRank: 2,
        date: ret.date,
        title: `Returned · ${lotLabel}`,
        detail: goodText,
        sub: [lot.jobWorkerName, ret.note.trim() || null]
          .filter(Boolean)
          .join(" · "),
        rejectedText,
        lostText: null,
        links: [
          {
            label: lotLabel,
            to: `/job-work?task=view:${encodeURIComponent(lot.recordId)}`,
          },
        ],
      });
    }

    if (lot.lostCones > 0 || lot.lostKg > 0) {
      const lastDate =
        returns.length > 0
          ? (returns.at(-1)?.date ?? lot.date)
          : (lot.closedAt?.slice(0, 10) ?? lot.date);
      events.push({
        id: `lost:${lot.id}`,
        kind: "return",
        orderRank: 2.5,
        date: lastDate,
        title: `Marked lost · ${lotLabel}`,
        detail:
          formatPairText(
            lot.lostCones > 0 ? lot.lostCones : null,
            lot.lostKg > 0 ? lot.lostKg : null,
          ) ?? NOT_COUNTED_LABEL,
        sub: lot.jobWorkerName,
        rejectedText: null,
        lostText:
          lot.lostCones > 0
            ? `${fmtInt(lot.lostCones)} lost`
            : `${fmtKg(lot.lostKg)} kg lost`,
        links: [
          {
            label: lotLabel,
            to: `/job-work?task=view:${encodeURIComponent(lot.recordId)}`,
          },
        ],
      });
    }

    if (lot.rejectsRemovedCones > 0) {
      events.push({
        id: `reject-removed:${lot.id}`,
        kind: "reject",
        orderRank: 4,
        date: lot.closedAt?.slice(0, 10) ?? lot.date,
        title: `Rejects removed · ${lotLabel}`,
        detail: `${fmtInt(lot.rejectsRemovedCones)} removed from reject list`,
        sub: lot.jobWorkerName,
        rejectedText: null,
        lostText: null,
        links: [
          {
            label: lotLabel,
            to: `/job-work?task=view:${encodeURIComponent(lot.recordId)}`,
          },
        ],
      });
    }
  }

  for (const delivery of deliveries) {
    const qty =
      formatPairText(delivery.cones, delivery.netKg) ?? NOT_COUNTED_LABEL;
    events.push({
      id: `delivery:${delivery.challanId}`,
      kind: "delivery",
      orderRank: 5,
      date: delivery.date,
      title: `Delivered · ${delivery.challanNo}`,
      detail: qty,
      sub: null,
      rejectedText: null,
      lostText: null,
      links: [
        {
          label: `Open ${delivery.challanNo}`,
          to: `/challans?task=view:${encodeURIComponent(delivery.challanId)}`,
        },
      ],
    });
  }

  return events.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.orderRank - b.orderRank ||
      a.id.localeCompare(b.id),
  );
}
