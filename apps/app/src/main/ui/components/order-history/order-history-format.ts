/**
 * Pure formatting, totals and history-building helpers for order rows.
 * Unknown counts stay "Not counted" (never zero or a warning).
 */
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { roundKg } from "@kataria-syntex/shared/weight";
import {
  NO_CHALLAN_LABEL,
  UNCOUNTED_RETURN_LABEL,
  type OrderRowProgress,
  type OrderRowStage,
} from "@kataria-syntex/shared/flow-core";
import type { JobWorkLotStateRecord } from "@kataria-syntex/shared/job-work-flow";
import { slashTitle } from "@/ui/components/heading-text";

export const NOT_COUNTED_LABEL = "Not counted";
const EMPTY_DASH = "-";

export type OrderHistoryRow = {
  id: string;
  orderId: string;
  date: string;
  refNo: string;
  partyName: string;
  denier: string;
  colorId: string | null;
  colorName: string | null;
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

export type HistoryQtyDisplay = {
  primary: string;
  secondary: string | null;
  muted: boolean;
};

/**
 * Formats one figure cell: cones first, kg second and quieter.
 * Never prints an unknown value as zero or a warning.
 */
export function formatHistoryQty(
  cones: number | null | undefined,
  kg: number | null | undefined,
  options?: {
    uncounted?: boolean;
    zeroAsDash?: boolean;
    emptyLabel?: string;
  },
): HistoryQtyDisplay {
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
export function formatHistoryGood(row: {
  sentCones: number;
  sentKg: number;
  goodCones: number;
  goodKg: number;
  counted: boolean;
  hasReturn?: boolean;
}): HistoryQtyDisplay {
  const hasSent = row.sentCones > 0 || row.sentKg > 0;
  if (!row.counted) {
    if (row.goodCones === 0 && row.goodKg === 0) {
      return { primary: NOT_COUNTED_LABEL, secondary: null, muted: true };
    }
    return {
      primary:
        row.goodCones > 0 ? fmtInt(row.goodCones) : `${fmtKg(row.goodKg)} kg`,
      secondary: NOT_COUNTED_LABEL,
      muted: false,
    };
  }
  if (!hasSent && !row.hasReturn && row.goodCones === 0 && row.goodKg === 0) {
    return { primary: EMPTY_DASH, secondary: null, muted: true };
  }
  return formatHistoryQty(row.goodCones, row.goodKg);
}

/**
 * Weight difference (sent kg minus returned kg).
 * Reads "Not counted" when a return happened without counts; otherwise a dash
 * until both sent and returned weights exist.
 */
export function formatWeightDiff(
  diffKg: number | null | undefined,
  options?: { uncounted?: boolean },
): { text: string; muted: boolean } {
  if (diffKg === null || diffKg === undefined) {
    return {
      text: options?.uncounted ? NOT_COUNTED_LABEL : EMPTY_DASH,
      muted: true,
    };
  }
  return { text: `${fmtKg(diffKg)} kg`, muted: false };
}

/** Party and order reference title for an order row history dialog. */
export function historyRowTitle(
  row: Pick<OrderHistoryRow, "partyName" | "refNo">,
): string {
  const party = row.partyName.trim() || "Unknown party";
  const ref = row.refNo.trim();
  return ref ? slashTitle(ref, party) : party;
}

/** Denier and optional color (blank color stays omitted, never "Undyed"). */
export function historyRowSubtitle(
  row: Pick<OrderHistoryRow, "denier" | "colorId" | "colorName">,
): string {
  const parts: string[] = [];
  if (row.denier.trim()) parts.push(row.denier.trim());
  const color = row.colorId ? row.colorName?.trim() : "";
  if (color) parts.push(color);
  return parts.join(" · ");
}

/** Remaining undelivered quantity for an order row (null when finished, cancelled or untargeted). */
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

export type OrderSummaryTotals = {
  orderedCones: number;
  orderedKg: number;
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
};

/** Sums figures across all non-cancelled lines of an order. */
export function computeOrderSummaryTotals(
  lines: readonly {
    status: string;
    targetCones: number | null;
    targetKg: number | null;
    progress: OrderRowProgress;
    weightDiffKg?: number | null;
  }[],
): OrderSummaryTotals {
  let orderedCones = 0;
  let orderedKg = 0;
  let sentCones = 0;
  let sentKg = 0;
  let goodCones = 0;
  let goodKg = 0;
  let rejectedOpenCones = 0;
  let lostCones = 0;
  let lostKg = 0;
  let deliveredCones = 0;
  let deliveredKg = 0;
  let leftCones = 0;
  let leftKg = 0;
  let hasLeftCones = false;
  let hasLeftKg = false;
  let diffSum = 0;
  let hasDiff = false;
  let counted = true;
  let hasReturn = false;

  for (const line of lines) {
    if (line.status === "cancelled") continue;
    const p = line.progress;
    orderedCones += line.targetCones ?? 0;
    orderedKg = roundKg(orderedKg + (line.targetKg ?? 0));
    sentCones += p.sentCones;
    sentKg = roundKg(sentKg + p.sentKg);
    goodCones += p.goodCones;
    goodKg = roundKg(goodKg + p.goodKg);
    rejectedOpenCones += p.rejectedOpenCones;
    lostCones += p.lostCones;
    lostKg = roundKg(lostKg + p.lostKg);
    deliveredCones += p.deliveredCones;
    deliveredKg = roundKg(deliveredKg + p.deliveredKg);
    if (!p.counted) counted = false;
    if (p.hasReturn) hasReturn = true;

    const left = computeOrderRowLeft(
      line.status,
      line.targetCones,
      line.targetKg,
      p.deliveredCones,
      p.deliveredKg,
    );
    if (left.leftCones !== null) {
      hasLeftCones = true;
      leftCones += left.leftCones;
    }
    if (left.leftKg !== null) {
      hasLeftKg = true;
      leftKg = roundKg(leftKg + left.leftKg);
    }
    if (line.weightDiffKg !== null && line.weightDiffKg !== undefined) {
      hasDiff = true;
      diffSum = roundKg(diffSum + line.weightDiffKg);
    }
  }

  return {
    orderedCones: Math.round(orderedCones),
    orderedKg,
    sentCones: Math.round(sentCones),
    sentKg,
    goodCones: Math.round(goodCones),
    goodKg,
    rejectedOpenCones: Math.round(rejectedOpenCones),
    lostCones: Math.round(lostCones),
    lostKg,
    deliveredCones: Math.round(deliveredCones),
    deliveredKg,
    leftCones: hasLeftCones ? Math.round(leftCones) : null,
    leftKg: hasLeftKg ? leftKg : null,
    weightDiffKg: hasDiff ? diffSum : null,
    counted,
    hasReturn,
  };
}

type HistoryLink = {
  label: string;
  to: string;
};

export type HistoryEventKind =
  "order" | "send" | "return" | "redye" | "reject" | "delivery";

export type HistoryEvent = {
  id: string;
  kind: HistoryEventKind;
  orderRank: number;
  date: string;
  title: string;
  detail: string;
  sub: string | null;
  rejectedText: string | null;
  lostText: string | null;
  links: HistoryLink[];
};

export type HistoryDeliveryItem = {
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
 * Builds the chronological history of an order row across order, sends,
 * returns, rejects, re-dyeing and deliveries.
 */
export function buildOrderHistoryEvents(params: {
  row: OrderHistoryRow;
  lots: readonly JobWorkLotStateRecord[];
  forwardRedyes: readonly JobWorkLotStateRecord[];
  deliveries: readonly HistoryDeliveryItem[];
}): HistoryEvent[] {
  const { row, lots, forwardRedyes, deliveries } = params;
  const events: HistoryEvent[] = [];

  const orderedQty = formatPairText(row.orderedCones, row.orderedKg);
  events.push({
    id: `order:${row.id}`,
    kind: "order",
    orderRank: 0,
    date: row.date,
    title: `Ordered · ${row.refNo}`,
    detail: orderedQty ?? "No quantity entered",
    sub: row.partyName ? row.partyName : null,
    rejectedText: null,
    lostText: null,
    links: row.orderId
      ? [
          {
            label: `Open ${row.refNo}`,
            to: `/orders?task=detail:${encodeURIComponent(row.orderId)}`,
          },
        ]
      : [],
  });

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
    const matchingAlloc = lot.allocations.find(
      (alloc) => alloc.orderLineId === row.id,
    );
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
