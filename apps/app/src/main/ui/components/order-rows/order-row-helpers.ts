import { fmtDay, fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import {
  UNCOUNTED_RETURN_LABEL,
  computeOrderRowStage,
  orderRowNeeds,
  type OrderRowNeed,
  type OrderRowProgress,
  type OrderRowStage,
} from "@kataria-syntex/shared/flow-core";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import type { OrderRecord } from "@kataria-syntex/shared/orders";

/**
 * Non-exclusive need filters for Orders rows (contract Section 9).
 * `all_open` omits the `needs` param so the server returns every row that is
 * neither finished nor cancelled.
 */
export type OrderRowNeedFilter = "all_open" | OrderRowNeed;

export type OrderRowNeedDef = {
  id: OrderRowNeedFilter;
  label: string;
};

export const ORDER_ROW_NEED_DEFS: readonly OrderRowNeedDef[] = [
  { id: "all_open", label: "All open" },
  { id: "to_send", label: "Not sent" },
  { id: "at_worker", label: "With job worker" },
  { id: "ready", label: "Ready to deliver" },
  { id: "finished", label: "Finished" },
  { id: "cancelled", label: "Cancelled" },
] as const;

const NEED_DEF_BY_ID = new Map<OrderRowNeedFilter, OrderRowNeedDef>(
  ORDER_ROW_NEED_DEFS.map((def) => [def.id, def]),
);

export function orderRowNeedLabel(need: OrderRowNeedFilter): string {
  return NEED_DEF_BY_ID.get(need)?.label ?? need;
}

export type OrderRowStageDef = {
  id: OrderRowStage;
  label: string;
  tone: "default" | "secondary" | "warning" | "success" | "destructive";
};

export const ORDER_ROW_STAGE_DEFS: readonly OrderRowStageDef[] = [
  { id: "not_sent", label: "Not sent", tone: "secondary" },
  { id: "at_worker", label: "With job worker", tone: "warning" },
  { id: "ready", label: "Ready to deliver", tone: "default" },
  { id: "finished", label: "Finished", tone: "success" },
  { id: "cancelled", label: "Cancelled", tone: "secondary" },
] as const;

const STAGE_DEF_BY_ID = new Map<OrderRowStage, OrderRowStageDef>(
  ORDER_ROW_STAGE_DEFS.map((def) => [def.id, def]),
);

export function orderRowStageLabel(stage: OrderRowStage): string {
  return STAGE_DEF_BY_ID.get(stage)?.label ?? stage;
}

export function orderRowStageTone(
  stage: OrderRowStage,
): "default" | "secondary" | "warning" | "success" | "destructive" {
  return STAGE_DEF_BY_ID.get(stage)?.tone ?? "secondary";
}

const KG_EPSILON = 0.0005;

export function emptyOrderRowProgress(
  orderedCones: number | null,
  orderedKg: number | null,
): OrderRowProgress {
  return {
    orderedCones,
    orderedKg,
    sentCones: 0,
    sentKg: 0,
    toSendCones: orderedCones,
    toSendKg: orderedKg,
    pendingCones: 0,
    pendingKg: 0,
    goodCones: 0,
    goodKg: 0,
    readyCones: 0,
    readyKg: 0,
    rejectedCones: 0,
    rejectedOpenCones: 0,
    lostCones: 0,
    lostKg: 0,
    deliveredCones: 0,
    deliveredKg: 0,
    counted: true,
    hasReturn: false,
    hasOpenLot: false,
  };
}

/** Blank color stays blank (never "Undyed"), matching the owner's rule. */
export function orderRowHeadline(row: {
  colorId: string | null;
  colorName: string | null;
  denier: string;
}): string {
  const color = row.colorId ? row.colorName?.trim() : "";
  return color ? `${color} · ${row.denier}` : row.denier;
}

export function orderRowIsOverdue(
  row: { dueDate: string | null; stage: OrderRowStage },
  today: string,
): boolean {
  if (!row.dueDate) return false;
  if (row.stage === "finished" || row.stage === "cancelled") return false;
  return row.dueDate < today;
}

export type OrderRowStep = {
  key: "ordered" | "sent" | "returned" | "delivered";
  label: string;
  value: string;
  sub?: string;
  state: "full" | "part" | "empty";
};

function stepState(
  actual: number,
  target: number | null,
): "full" | "part" | "empty" {
  if (actual <= 0) return "empty";
  if (target === null || target <= 0) return "full";
  if (actual >= target - KG_EPSILON) return "full";
  return "part";
}

function formatDualQty(
  cones: number | null,
  kg: number | null,
  preferCones: boolean,
): { value: string; sub?: string } {
  const hasCones = cones !== null && cones > 0;
  const hasKg = kg !== null && kg > KG_EPSILON;
  if (hasCones && hasKg) {
    return {
      value: fmtInt(cones),
      sub: `${fmtKg(kg)} kg`,
    };
  }
  if (hasCones) {
    return { value: fmtInt(cones) };
  }
  if (hasKg) {
    return { value: `${fmtKg(kg)} kg` };
  }
  return { value: preferCones ? "0" : "0 kg" };
}

/** Uses cones as the primary count when any cone figure exists on the row. */
export function rowUsesCones(progress: OrderRowProgress): boolean {
  return (
    (progress.orderedCones !== null && progress.orderedCones > 0) ||
    progress.sentCones > 0 ||
    progress.goodCones > 0 ||
    progress.rejectedCones > 0 ||
    progress.deliveredCones > 0 ||
    progress.pendingCones > 0
  );
}

/**
 * Formats Ordered, Sent, Returned, Delivered with dual units:
 * - Ordered always shows what was ordered (e.g. "100 kg" when kg-only, never "-").
 * - Cones lead when known; kg appears quietly beside/underneath when also known.
 */
export function orderRowSteps(progress: OrderRowProgress): OrderRowStep[] {
  const useCones = rowUsesCones(progress);
  const orderedHasCones =
    progress.orderedCones !== null && progress.orderedCones > 0;
  const orderedHasKg =
    progress.orderedKg !== null && progress.orderedKg > KG_EPSILON;

  const orderedQty = orderedHasCones
    ? {
        value: fmtInt(progress.orderedCones ?? 0),
        sub: orderedHasKg ? `${fmtKg(progress.orderedKg ?? 0)} kg` : undefined,
      }
    : orderedHasKg
      ? { value: `${fmtKg(progress.orderedKg ?? 0)} kg` }
      : { value: "-" };

  const sentQty = formatDualQty(progress.sentCones, progress.sentKg, useCones);

  const returnedEmptyUncounted =
    progress.hasReturn &&
    !progress.counted &&
    progress.goodCones === 0 &&
    progress.goodKg <= KG_EPSILON;
  const returnedQty = returnedEmptyUncounted
    ? { value: "-" }
    : formatDualQty(progress.goodCones, progress.goodKg, useCones);

  const deliveredQty = formatDualQty(
    progress.deliveredCones,
    progress.deliveredKg,
    useCones,
  );

  // Compare progress rules in matching units so kg-ordered rows with cone
  // sends still show honest progress bars.
  const sentState = orderedHasCones
    ? stepState(progress.sentCones, progress.orderedCones)
    : orderedHasKg && progress.sentKg > KG_EPSILON
      ? stepState(progress.sentKg, progress.orderedKg)
      : progress.sentCones > 0 || progress.sentKg > KG_EPSILON
        ? "full"
        : "empty";

  const returnedState =
    progress.hasReturn && !progress.counted
      ? "part"
      : progress.sentCones > 0
        ? stepState(progress.goodCones, progress.sentCones)
        : progress.sentKg > KG_EPSILON
          ? stepState(progress.goodKg, progress.sentKg)
          : orderedHasCones
            ? stepState(progress.goodCones, progress.orderedCones)
            : orderedHasKg
              ? stepState(progress.goodKg, progress.orderedKg)
              : progress.goodCones > 0 || progress.goodKg > KG_EPSILON
                ? "full"
                : "empty";

  const deliveredState = orderedHasCones
    ? stepState(progress.deliveredCones, progress.orderedCones)
    : orderedHasKg && progress.deliveredKg > KG_EPSILON
      ? stepState(progress.deliveredKg, progress.orderedKg)
      : progress.deliveredCones > 0 || progress.deliveredKg > KG_EPSILON
        ? "part"
        : "empty";

  return [
    {
      key: "ordered",
      label: "Ordered",
      value: orderedQty.value,
      sub: orderedQty.sub,
      state: orderedHasCones || orderedHasKg ? "full" : "empty",
    },
    {
      key: "sent",
      label: "Sent",
      value: sentQty.value,
      sub: sentQty.sub,
      state: sentState,
    },
    {
      key: "returned",
      label: "Returned",
      value: returnedQty.value,
      sub: returnedQty.sub,
      state: returnedState,
    },
    {
      key: "delivered",
      label: "Delivered",
      value: deliveredQty.value,
      sub: deliveredQty.sub,
      state: deliveredState,
    },
  ];
}

/** Overall order-level steps summed across non-cancelled lines for Orders mode. */
export function orderSummarySteps(order: OrderRecord): OrderRowStep[] {
  const activeLines = order.lines.filter((line) => line.status !== "cancelled");
  const orderedConesSum = activeLines.reduce(
    (sum, line) => sum + (line.targetCones ?? 0),
    0,
  );
  const orderedKgSum =
    activeLines.reduce(
      (sum, line) => sum + Math.round((line.targetKg ?? 0) * 1000),
      0,
    ) / 1000;
  const p = order.progress;
  const progress: OrderRowProgress = {
    orderedCones: orderedConesSum > 0 ? orderedConesSum : null,
    orderedKg: orderedKgSum > 0 ? orderedKgSum : null,
    sentCones: p?.sentCones ?? 0,
    sentKg: p?.sentKg ?? 0,
    toSendCones: null,
    toSendKg: null,
    pendingCones: Math.max(0, (p?.sentCones ?? 0) - (p?.receivedCones ?? 0)),
    pendingKg: Math.max(0, (p?.sentKg ?? 0) - (p?.receivedKg ?? 0)),
    goodCones: p?.receivedCones ?? 0,
    goodKg: p?.receivedKg ?? 0,
    readyCones: Math.max(
      0,
      (p?.receivedCones ?? 0) - (p?.dispatchedCones ?? 0),
    ),
    readyKg: Math.max(0, (p?.receivedKg ?? 0) - (p?.dispatchedKg ?? 0)),
    rejectedCones: 0,
    rejectedOpenCones: 0,
    lostCones: 0,
    lostKg: 0,
    deliveredCones: p?.dispatchedCones ?? 0,
    deliveredKg: p?.dispatchedKg ?? 0,
    counted: true,
    hasReturn: (p?.receivedCones ?? 0) > 0 || (p?.receivedKg ?? 0) > 0,
    hasOpenLot:
      (p?.sentCones ?? 0) > (p?.receivedCones ?? 0) ||
      (p?.sentKg ?? 0) > (p?.receivedKg ?? 0) + KG_EPSILON,
  };
  return orderRowSteps(progress);
}

export type OrderRowStatusLine = {
  main: string;
  rejected?: string;
  tone: "neutral" | "active" | "ready" | "warning" | "done" | "cancelled";
};

function qtyUnitText(cones: number, kg: number, useCones: boolean): string {
  return useCones ? fmtInt(cones) : `${fmtKg(kg)} kg`;
}

/**
 * Names every active part of a row at once per contract Section 9:
 * e.g. "80 ready, 100 with Surat Dye Works, 320 not sent".
 * Shows `rejectedOpenCones` (re-dyed or removed rejects are no longer open).
 * Never prints vague "more to send": shows exact kg/cones remaining or stays silent.
 */
export function orderRowStatusLine(row: {
  status: string;
  stage?: OrderRowStage;
  jobWorkerName: string | null;
  progress: OrderRowProgress;
}): OrderRowStatusLine {
  const { status, jobWorkerName, progress } = row;
  const stage = row.stage ?? computeOrderRowStage(status, progress);
  const useCones = rowUsesCones(progress);
  const worker = jobWorkerName?.trim() || "job worker";

  if (stage === "cancelled") {
    return { main: "Cancelled", tone: "cancelled" };
  }
  if (stage === "finished") {
    return { main: "Finished", tone: "done" };
  }

  const needs = orderRowNeeds(status, progress);
  const segments: string[] = [];

  if (needs.ready) {
    if (progress.hasReturn && !progress.counted) {
      const readyQty = useCones ? progress.readyCones : progress.readyKg;
      if (readyQty !== null && readyQty > 0) {
        segments.push(
          `${qtyUnitText(progress.readyCones ?? 0, progress.readyKg ?? 0, useCones)} ready`,
        );
      } else {
        segments.push(UNCOUNTED_RETURN_LABEL);
      }
    } else if (
      useCones &&
      progress.readyCones !== null &&
      progress.readyCones > 0
    ) {
      segments.push(`${fmtInt(progress.readyCones)} ready`);
    } else if (
      !useCones &&
      progress.readyKg !== null &&
      progress.readyKg > KG_EPSILON
    ) {
      segments.push(`${fmtKg(progress.readyKg)} kg ready`);
    } else {
      segments.push("Ready to deliver");
    }
  }

  if (needs.atWorker) {
    const pendingQty = useCones ? progress.pendingCones : progress.pendingKg;
    if (pendingQty > 0) {
      segments.push(
        `${qtyUnitText(progress.pendingCones, progress.pendingKg, useCones)} with ${worker}`,
      );
    } else {
      segments.push(`With ${worker}`);
    }
  }

  if (needs.toSend) {
    if (progress.toSendCones !== null && progress.toSendCones > 0) {
      segments.push(`${fmtInt(progress.toSendCones)} not sent`);
    } else if (
      progress.toSendKg !== null &&
      progress.toSendKg > KG_EPSILON &&
      (progress.sentCones === 0 || progress.sentKg > KG_EPSILON)
    ) {
      segments.push(`${fmtKg(progress.toSendKg)} kg not sent`);
    } else if (
      progress.orderedCones === null &&
      progress.orderedKg === null &&
      segments.length === 0
    ) {
      segments.push("Not sent yet");
    }
    // Otherwise stay silent when ordered and sent units cannot be compared directly.
  }

  const rejected =
    progress.rejectedOpenCones > 0
      ? `${fmtInt(progress.rejectedOpenCones)} rejected`
      : undefined;

  if (segments.length === 0) {
    if (progress.deliveredCones > 0 || progress.deliveredKg > 0) {
      return {
        main: `${qtyUnitText(progress.deliveredCones, progress.deliveredKg, useCones)} delivered`,
        rejected,
        tone: "ready",
      };
    }
    return { main: "Not sent yet", rejected, tone: "neutral" };
  }

  const tone: OrderRowStatusLine["tone"] =
    progress.hasReturn && !progress.counted && progress.readyCones === null
      ? "warning"
      : needs.ready
        ? "ready"
        : needs.atWorker
          ? "active"
          : "neutral";

  return {
    main: segments.join(", "),
    rejected,
    tone,
  };
}

export type OrderRowPrimaryAction = {
  kind: "send" | "return" | "deliver" | "reopen";
  label: string;
  shortLabel: string;
};

/** Primary button follows stage (cancelled, finished, ready, at_worker, not_sent). */
export function orderRowPrimaryAction(
  stage: OrderRowStage,
): OrderRowPrimaryAction {
  switch (stage) {
    case "ready":
      return {
        kind: "deliver",
        label: "Make delivery challan",
        shortLabel: "Deliver",
      };
    case "at_worker":
      return {
        kind: "return",
        label: "Mark returned",
        shortLabel: "Mark returned",
      };
    case "not_sent":
      return {
        kind: "send",
        label: "Send to job work",
        shortLabel: "Send",
      };
    case "finished":
    case "cancelled":
      return {
        kind: "reopen",
        label: "Reopen row",
        shortLabel: "Reopen",
      };
  }
}

export type OrderRowMetaFacts = {
  orderAndParty: string;
  dueLabel: string | null;
  workerLabel: string | null;
};

export function orderRowMetaFacts(row: {
  orderNo: string;
  partyName: string;
  dueDate: string | null;
  jobWorkerName?: string | null;
}): OrderRowMetaFacts {
  return {
    orderAndParty: `${row.partyName} · ${row.orderNo}`,
    dueLabel: row.dueDate ? fmtDay(row.dueDate) : null,
    workerLabel: row.jobWorkerName?.trim() || null,
  };
}

/** Contract handoff address: values are URI-encoded, row IDs joined by commas. */
export function orderRowsHandoffHref(
  target: "/job-work" | "/challans",
  rowIds: readonly string[],
): string {
  const encoded = encodeURIComponent(rowIds.join(","));
  return `${target}?task=new&rows=${encoded}`;
}

export type SelectionActionState = {
  enabled: boolean;
  reason?: string;
};

export type OrderRowSelectionSummary = {
  count: number;
  totalCones: number;
  totalKg: number;
  send: SelectionActionState;
  markReturned: SelectionActionState;
  deliver: SelectionActionState;
};

export function orderRowSelectionSummary(
  selected: readonly OrderRowItem[],
): OrderRowSelectionSummary {
  const count = selected.length;
  let totalCones = 0;
  let totalKg = 0;
  const partyIds = new Set<string>();
  let hasCancelled = false;
  let hasFinished = false;
  let hasNoOpenLot = false;

  for (const row of selected) {
    partyIds.add(row.partyId);
    if (row.progress.orderedCones !== null) {
      totalCones += row.progress.orderedCones;
    }
    if (row.progress.orderedKg !== null) {
      totalKg += row.progress.orderedKg;
    }
    if (row.stage === "cancelled") hasCancelled = true;
    if (row.stage === "finished") hasFinished = true;
    if (!row.progress.hasOpenLot && !row.needs.atWorker) {
      hasNoOpenLot = true;
    }
  }

  const send: SelectionActionState =
    count === 0
      ? { enabled: false, reason: "Tick rows to send" }
      : hasCancelled
        ? { enabled: false, reason: "Cancelled rows cannot be sent" }
        : hasFinished
          ? { enabled: false, reason: "Reopen finished rows first" }
          : { enabled: true };

  const markReturned: SelectionActionState =
    count === 0
      ? { enabled: false, reason: "Tick rows at a job worker" }
      : hasNoOpenLot
        ? { enabled: false, reason: "Pick only rows with yarn at a job worker" }
        : { enabled: true };

  const deliver: SelectionActionState =
    count === 0
      ? { enabled: false, reason: "Tick rows to deliver" }
      : hasCancelled
        ? { enabled: false, reason: "Cancelled rows cannot be delivered" }
        : partyIds.size > 1
          ? { enabled: false, reason: "Pick rows of one party only" }
          : { enabled: true };

  return {
    count,
    totalCones: Math.round(totalCones),
    totalKg: Math.round(totalKg * 1000) / 1000,
    send,
    markReturned,
    deliver,
  };
}

export type WorkerSendGroup = {
  workerId: string;
  workerName: string;
  rows: OrderRowItem[];
};

export function groupRowsByJobWorker(rows: readonly OrderRowItem[]): {
  missingWorker: OrderRowItem[];
  groups: WorkerSendGroup[];
} {
  const missingWorker: OrderRowItem[] = [];
  const map = new Map<string, WorkerSendGroup>();
  for (const row of rows) {
    if (!row.jobWorkerId) {
      missingWorker.push(row);
      continue;
    }
    let group = map.get(row.jobWorkerId);
    if (!group) {
      group = {
        workerId: row.jobWorkerId,
        workerName: row.jobWorkerName?.trim() || "Job worker",
        rows: [],
      };
      map.set(row.jobWorkerId, group);
    }
    group.rows.push(row);
  }
  return { missingWorker, groups: [...map.values()] };
}

export function selectionConesLabel(summary: {
  count: number;
  totalCones: number;
  totalKg: number;
}): string {
  const rowWord = summary.count === 1 ? "row" : "rows";
  const parts = [`${fmtInt(summary.count)} ${rowWord}`];
  if (summary.totalCones > 0) {
    parts.push(`${fmtInt(summary.totalCones)} cones`);
  } else if (summary.totalKg > 0) {
    parts.push(`${fmtKg(summary.totalKg)} kg`);
  }
  return parts.join(" · ");
}
