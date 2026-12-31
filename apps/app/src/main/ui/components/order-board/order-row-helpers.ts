import { fmtDay, fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { roundKg } from "@kataria-syntex/shared/weight";
import {
  UNCOUNTED_RETURN_LABEL,
  computeOrderRowStage,
  orderRowNeeds,
  type OrderRowProgress,
  type OrderRowStage,
} from "@kataria-syntex/shared/flow-core";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import type { OrderRecord } from "@kataria-syntex/shared/orders";

export type BoardLaneId = "to_send" | "at_worker" | "ready";

type OrderRowStageDef = {
  id: OrderRowStage;
  label: string;
  tone: "default" | "secondary" | "warning" | "success" | "destructive";
};

const ORDER_ROW_STAGE_DEFS: readonly OrderRowStageDef[] = [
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

/** Blank color stays blank (never "Undyed"). */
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

/** Short summary of an order's items for the Orders list (e.g. "Navy · 20/1, +2 more"). */
export function orderItemsShort(order: OrderRecord): string {
  const activeLines = order.lines.filter((line) => line.status !== "cancelled");
  const lines = activeLines.length > 0 ? activeLines : order.lines;
  const first = lines[0];
  if (!first) return "No items";
  const label = orderRowHeadline({
    colorId: first.colorId,
    colorName: first.colorName,
    denier: first.denier,
  });
  return lines.length > 1
    ? `${label}, +${fmtInt(lines.length - 1)} more`
    : label;
}

/** Total ordered cones and kg for the Orders list (cones first, kg quieter). */
export function orderTotalOrdered(order: OrderRecord): {
  primary: string;
  secondary: string | null;
  muted: boolean;
} {
  const activeLines = order.lines.filter((line) => line.status !== "cancelled");
  const lines = activeLines.length > 0 ? activeLines : order.lines;
  let cones = 0;
  let kg = 0;
  for (const line of lines) {
    cones += line.targetCones ?? 0;
    kg = roundKg(kg + (line.targetKg ?? 0));
  }
  const hasCones = cones > 0;
  const hasKg = kg > KG_EPSILON;
  if (hasCones && hasKg) {
    return {
      primary: fmtInt(Math.round(cones)),
      secondary: `${fmtKg(kg)} kg`,
      muted: false,
    };
  }
  if (hasCones) {
    return {
      primary: fmtInt(Math.round(cones)),
      secondary: null,
      muted: false,
    };
  }
  if (hasKg) {
    return { primary: `${fmtKg(kg)} kg`, secondary: null, muted: false };
  }
  return { primary: "-", secondary: null, muted: true };
}

function formatConeLabel(cones: number): string {
  const rounded = Math.round(cones);
  return `${fmtInt(rounded)} ${rounded === 1 ? "cone" : "cones"}`;
}

export type BoardCardQty = {
  primary: string;
  secondary: string | null;
  rejected: string | null;
  muted: boolean;
  tone: "neutral" | "warning";
  accessible: string;
};

/**
 * Quantity for ONE Home board column only:
 * - Not sent: still to send
 * - With job worker: still with them
 * - Ready to deliver: ready and not delivered
 * Never shows figures from another column or four-step totals.
 */
export function boardColumnQty(
  laneId: BoardLaneId,
  progress: OrderRowProgress,
): BoardCardQty {
  const rejected =
    progress.rejectedOpenCones > 0
      ? `${fmtInt(progress.rejectedOpenCones)} rejected`
      : null;

  if (laneId === "to_send") {
    if (progress.toSendCones !== null && progress.toSendCones > 0) {
      const primary = formatConeLabel(progress.toSendCones);
      const secondary =
        progress.toSendKg !== null && progress.toSendKg > KG_EPSILON
          ? `${fmtKg(progress.toSendKg)} kg`
          : null;
      return {
        primary,
        secondary,
        rejected,
        muted: false,
        tone: "neutral",
        accessible: `${primary}${secondary ? `, ${secondary}` : ""} to send`,
      };
    }
    if (progress.toSendKg !== null && progress.toSendKg > KG_EPSILON) {
      const primary = `${fmtKg(progress.toSendKg)} kg`;
      return {
        primary,
        secondary: null,
        rejected,
        muted: false,
        tone: "neutral",
        accessible: `${primary} to send`,
      };
    }
    return {
      primary: "Not sent yet",
      secondary: null,
      rejected,
      muted: true,
      tone: "neutral",
      accessible: "Not sent yet",
    };
  }

  if (laneId === "at_worker") {
    if (progress.pendingCones > 0) {
      const primary = formatConeLabel(progress.pendingCones);
      const secondary =
        progress.pendingKg > KG_EPSILON
          ? `${fmtKg(progress.pendingKg)} kg`
          : null;
      return {
        primary,
        secondary,
        rejected,
        muted: false,
        tone: "neutral",
        accessible: `${primary}${secondary ? `, ${secondary}` : ""} with job worker`,
      };
    }
    if (progress.pendingKg > KG_EPSILON) {
      const primary = `${fmtKg(progress.pendingKg)} kg`;
      return {
        primary,
        secondary: null,
        rejected,
        muted: false,
        tone: "neutral",
        accessible: `${primary} with job worker`,
      };
    }
    return {
      primary: "At job worker",
      secondary: null,
      rejected,
      muted: true,
      tone: "neutral",
      accessible: "At job worker",
    };
  }

  // ready
  const uncountedShort =
    progress.hasReturn &&
    !progress.counted &&
    (progress.readyCones === null || progress.readyCones === 0) &&
    (progress.readyKg === null || progress.readyKg <= KG_EPSILON);
  if (uncountedShort) {
    return {
      primary: UNCOUNTED_RETURN_LABEL,
      secondary: null,
      rejected,
      muted: true,
      tone: "warning",
      accessible: UNCOUNTED_RETURN_LABEL,
    };
  }
  if (progress.readyCones !== null && progress.readyCones > 0) {
    const primary = formatConeLabel(progress.readyCones);
    const secondary =
      progress.readyKg !== null && progress.readyKg > KG_EPSILON
        ? `${fmtKg(progress.readyKg)} kg`
        : null;
    return {
      primary,
      secondary,
      rejected,
      muted: false,
      tone: "neutral",
      accessible: `${primary}${secondary ? `, ${secondary}` : ""} ready to deliver`,
    };
  }
  if (progress.readyKg !== null && progress.readyKg > KG_EPSILON) {
    const primary = `${fmtKg(progress.readyKg)} kg`;
    return {
      primary,
      secondary: null,
      rejected,
      muted: false,
      tone: "neutral",
      accessible: `${primary} ready to deliver`,
    };
  }
  return {
    primary: "Ready to deliver",
    secondary: null,
    rejected,
    muted: true,
    tone: "neutral",
    accessible: "Ready to deliver",
  };
}

/** Uses cones as the primary count when any cone figure exists on the row. */
function rowUsesCones(progress: OrderRowProgress): boolean {
  return (
    (progress.orderedCones !== null && progress.orderedCones > 0) ||
    progress.sentCones > 0 ||
    progress.goodCones > 0 ||
    progress.rejectedCones > 0 ||
    progress.deliveredCones > 0 ||
    progress.pendingCones > 0
  );
}

type OrderRowStatusLine = {
  main: string;
  rejected?: string;
  tone: "neutral" | "active" | "ready" | "warning" | "done" | "cancelled";
};

function qtyUnitText(cones: number, kg: number, useCones: boolean): string {
  return useCones ? fmtInt(cones) : `${fmtKg(kg)} kg`;
}

/**
 * Names every active part of a row at once (used in Order details).
 * Shows `rejectedOpenCones` (re-dyed or removed rejects are no longer open).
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

type OrderRowPrimaryAction = {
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

type OrderRowMetaFacts = {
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

type SelectionActionState = {
  enabled: boolean;
  reason?: string;
};

type OrderRowSelectionSummary = {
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
