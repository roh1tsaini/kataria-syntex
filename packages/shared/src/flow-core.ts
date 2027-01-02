/**
 * Zod-free constants, types and pure calculations for the Order, Job Work and
 * Delivery flow.
 *
 * Cones are the main count and kg is shown second. When a row or lot has no
 * cones, the same rules run in kg. Unknown values stay null and are never
 * shown as zero.
 */
import { boxNetKg, challanRowWeights, type TareRowInput } from "./challan-core";
import type { TareItemSnapshot } from "./tare-item";
import { roundKg } from "./weight";

/** `operation_sequences` counter codes, one per firm, never restarted. */
export const LOT_COUNTER = "LOT";
export const JW_BOX_COUNTER = "JWBOX";
export const DC_BOX_COUNTER = "DCBOX";

export const NO_CHALLAN_LABEL = "No challan";
export const UNCOUNTED_RETURN_LABEL = "Returned, not counted";

export const JOB_WORK_LOT_STATES = ["out", "partial", "returned"] as const;
type JobWorkLotState = (typeof JOB_WORK_LOT_STATES)[number];

export const RETURN_REST_MODES = ["close", "pending", "lost"] as const;
export type ReturnRestMode = (typeof RETURN_REST_MODES)[number];

const SUGGEST_FINISHED_ACTIONS = ["finish", "ask", "keep"] as const;
export type SuggestFinishedAction = (typeof SUGGEST_FINISHED_ACTIONS)[number];

export const ORDER_ROW_STAGES = [
  "not_sent",
  "at_worker",
  "ready",
  "finished",
  "cancelled",
] as const;
export type OrderRowStage = (typeof ORDER_ROW_STAGES)[number];

export const ORDER_ROW_NEEDS = [
  "to_send",
  "at_worker",
  "ready",
  "finished",
  "cancelled",
] as const;
export type OrderRowNeed = (typeof ORDER_ROW_NEEDS)[number];

export type OrderRowNeeds = {
  toSend: boolean;
  atWorker: boolean;
  ready: boolean;
};

/** Shared lot-allocation reference. */
type LotAllocationInput = {
  orderId: string;
  cones: number | null;
};

/** Stored lot inputs needed for state and progress calculations. */
type LotCalcInput = {
  id: string;
  sentCones: number | null;
  sentKg: number | null;
  isRedye: boolean;
  closedAt: string | null;
  lostCones: number;
  lostKg: number;
  rejectsRemovedCones: number;
};

/** Stored return row inputs needed for state and progress calculations. */
type LotReturnInput = {
  cones: number | null;
  kg: number | null;
  rejectedCones: number;
  rejectedKg: number;
};

type LotComputedState = {
  state: JobWorkLotState;
  isClosed: boolean;
  hasReturn: boolean;
  counted: boolean;
  returnedCones: number | null;
  returnedKg: number | null;
  goodCones: number | null;
  goodKg: number | null;
  rejectedCones: number;
  rejectedKg: number;
  pendingCones: number | null;
  pendingKg: number | null;
  availableRejectsCones: number;
  weightDiffKg: number | null;
};

export type OrderRowProgress = {
  orderedCones: number | null;
  orderedKg: number | null;
  sentCones: number;
  sentKg: number;
  toSendCones: number | null;
  toSendKg: number | null;
  pendingCones: number;
  pendingKg: number;
  goodCones: number;
  goodKg: number;
  readyCones: number | null;
  readyKg: number | null;
  rejectedCones: number;
  rejectedOpenCones: number;
  lostCones: number;
  lostKg: number;
  deliveredCones: number;
  deliveredKg: number;
  counted: boolean;
  hasReturn: boolean;
  hasOpenLot: boolean;
};

type LotForOrderRow = LotCalcInput & {
  redyedFromCones?: number;
  returns: readonly LotReturnInput[];
  allocations: readonly LotAllocationInput[];
};

type DeliveryForOrderRow = {
  cones: number | null;
  netKg: number;
};

type OrderRowProgressInput = {
  orderedCones: number | null;
  orderedKg: number | null;
  status: string;
  lots: readonly LotForOrderRow[];
  deliveries: readonly DeliveryForOrderRow[];
};

type OrderRowInputForLot = {
  orderId: string;
  orderNo: string;
  partyName: string;
  denier: string;
  colorId: string | null;
  colorLabel: string;
  jobWorkerId: string | null;
  targetCones: number | null;
  targetKg: number | null;
};

type SuggestedLotAllocation = {
  orderId: string;
  orderNo: string;
  partyName: string;
  cones: number | null;
};

type SuggestedLot = {
  denier: string;
  colorId: string | null;
  colorLabel: string;
  jobWorkerId: string | null;
  totalCones: number | null;
  totalKg: number | null;
  allocations: SuggestedLotAllocation[];
};

const KG_EPSILON = 0.0005;

function parseOptionalNumber(
  value: string | number | null | undefined,
): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Lot-level sent totals across its boxes. Unknown stays null when no box
 * records cones or no box records gross weight.
 */
export function computeLotTotals(
  boxes: readonly TareRowInput[],
  tareItems: readonly TareItemSnapshot[],
): { sentCones: number | null; sentKg: number | null } {
  let hasCones = false;
  let conesSum = 0;
  let hasKg = false;
  let kgSum = 0;
  for (const box of boxes) {
    const cones = parseOptionalNumber(box.cones);
    if (cones !== null && cones > 0) {
      hasCones = true;
      conesSum += Math.round(cones);
    }
    const net = boxNetKg(box, tareItems);
    if (net !== null) {
      hasKg = true;
      kgSum += net;
    }
  }
  return {
    sentCones: hasCones ? Math.round(conesSum) : null,
    sentKg: hasKg ? roundKg(kgSum) : null,
  };
}

/** What a whole job work record sent. Weights stay null when none was weighed. */
export function jobWorkTotals(
  lots: readonly { boxes: readonly TareRowInput[] }[],
  tareItems: readonly TareItemSnapshot[],
) {
  const boxes = lots.flatMap((lot) => lot.boxes);
  const { sentCones, sentKg } = computeLotTotals(boxes, tareItems);
  const weighed = boxes
    .filter((box) => boxNetKg(box, tareItems) !== null)
    .map((box) => challanRowWeights(box, tareItems));
  const sum = (pick: (row: (typeof weighed)[number]) => number) =>
    weighed.length
      ? roundKg(weighed.reduce((total, row) => total + pick(row), 0))
      : null;
  return {
    totalLots: lots.length,
    totalBoxes: boxes.length,
    totalCones: sentCones,
    totalGrossKg: sum((row) => row.grossKg),
    totalLessKg: sum((row) => row.lessKg),
    totalNetKg: sentKg,
  };
}

/** Available rejects of a lot, never below zero. */
export function computeAvailableRejects(
  rejectedCones: number,
  redyedFromCones: number,
  removedCones: number,
): number {
  return Math.max(
    0,
    Math.round(rejectedCones - redyedFromCones - removedCones),
  );
}

/** Weight difference: sent minus returned, only when both are known. */
export function computeWeightDiffKg(
  sentKg: number | null,
  returnedKg: number | null,
): number | null {
  if (sentKg === null || returnedKg === null) return null;
  return roundKg(sentKg - returnedKg);
}

function isReturnUncounted(
  lot: Pick<LotCalcInput, "sentCones" | "sentKg">,
  ret: Pick<LotReturnInput, "cones" | "kg">,
): boolean {
  if (lot.sentCones !== null) return ret.cones === null;
  if (lot.sentKg !== null) return ret.cones === null && ret.kg === null;
  return ret.cones === null && ret.kg === null;
}

/** Computes the live status, quantities and available rejects of one lot. */
export function computeLotState(
  lot: Pick<
    LotCalcInput,
    | "sentCones"
    | "sentKg"
    | "closedAt"
    | "lostCones"
    | "lostKg"
    | "rejectsRemovedCones"
  >,
  returns: readonly LotReturnInput[],
  redyedFromCones = 0,
): LotComputedState {
  const hasReturn = returns.length > 0;
  const isClosed = lot.closedAt !== null;
  const counted = returns.every((ret) => !isReturnUncounted(lot, ret));

  const hasAnyConesReturn = returns.some((ret) => ret.cones !== null);
  const hasAnyKgReturn = returns.some((ret) => ret.kg !== null);

  const returnedCones = hasAnyConesReturn
    ? Math.round(returns.reduce((sum, ret) => sum + (ret.cones ?? 0), 0))
    : null;
  const returnedKg = hasAnyKgReturn
    ? roundKg(returns.reduce((sum, ret) => sum + (ret.kg ?? 0), 0))
    : null;

  const rejectedCones = Math.round(
    returns.reduce((sum, ret) => sum + (ret.rejectedCones || 0), 0),
  );
  const rejectedKg = roundKg(
    returns.reduce((sum, ret) => sum + (ret.rejectedKg || 0), 0),
  );

  const goodCones =
    returnedCones !== null ? Math.max(0, returnedCones - rejectedCones) : null;
  const goodKg =
    returnedKg !== null ? roundKg(Math.max(0, returnedKg - rejectedKg)) : null;

  const pendingCones = isClosed
    ? 0
    : lot.sentCones === null
      ? null
      : Math.max(
          0,
          Math.round(lot.sentCones - (returnedCones ?? 0) - lot.lostCones),
        );
  const pendingKg = isClosed
    ? 0
    : lot.sentKg === null
      ? null
      : roundKg(Math.max(0, lot.sentKg - (returnedKg ?? 0) - lot.lostKg));

  const state: JobWorkLotState = isClosed
    ? "returned"
    : hasReturn
      ? "partial"
      : "out";

  return {
    state,
    isClosed,
    hasReturn,
    counted,
    returnedCones,
    returnedKg,
    goodCones,
    goodKg,
    rejectedCones,
    rejectedKg,
    pendingCones,
    pendingKg,
    availableRejectsCones: computeAvailableRejects(
      rejectedCones,
      redyedFromCones,
      lot.rejectsRemovedCones,
    ),
    weightDiffKg: computeWeightDiffKg(lot.sentKg, returnedKg),
  };
}

/**
 * Decides whether a new return closes the lot and how much missing quantity
 * becomes lost, matching contract Section 3.
 */
export function computeReturnOutcome(
  lot: Pick<
    LotCalcInput,
    "sentCones" | "sentKg" | "lostCones" | "lostKg" | "rejectsRemovedCones"
  >,
  existingReturns: readonly LotReturnInput[],
  nextReturn: {
    cones: number | null;
    kg: number | null;
    rest: ReturnRestMode;
  },
  nowIso: string,
): { closedAt: string | null; lostCones: number; lostKg: number } {
  const before = computeLotState(
    { ...lot, closedAt: null },
    existingReturns,
    0,
  );
  if (isReturnUncounted(lot, nextReturn)) {
    return {
      closedAt: nowIso,
      lostCones: lot.lostCones,
      lostKg: lot.lostKg,
    };
  }
  if (lot.sentCones !== null && nextReturn.cones !== null) {
    const pendingBefore = before.pendingCones ?? 0;
    const missing = Math.round(pendingBefore - nextReturn.cones);
    if (missing <= 0) {
      return {
        closedAt: nowIso,
        lostCones: lot.lostCones,
        lostKg: lot.lostKg,
      };
    }
    if (nextReturn.rest === "lost") {
      const missingKg =
        before.pendingKg !== null && nextReturn.kg !== null
          ? roundKg(Math.max(0, before.pendingKg - nextReturn.kg))
          : lot.lostKg;
      return {
        closedAt: nowIso,
        lostCones: Math.round(lot.lostCones + missing),
        lostKg: roundKg(
          before.pendingKg !== null && nextReturn.kg !== null
            ? lot.lostKg + missingKg
            : lot.lostKg,
        ),
      };
    }
    if (nextReturn.rest === "close") {
      return {
        closedAt: nowIso,
        lostCones: lot.lostCones,
        lostKg: lot.lostKg,
      };
    }
    return {
      closedAt: null,
      lostCones: lot.lostCones,
      lostKg: lot.lostKg,
    };
  }
  if (lot.sentKg !== null && nextReturn.kg !== null) {
    const pendingKgBefore = before.pendingKg ?? 0;
    const missingKg = roundKg(pendingKgBefore - nextReturn.kg);
    if (missingKg <= KG_EPSILON) {
      return {
        closedAt: nowIso,
        lostCones: lot.lostCones,
        lostKg: lot.lostKg,
      };
    }
    if (nextReturn.rest === "lost") {
      return {
        closedAt: nowIso,
        lostCones: lot.lostCones,
        lostKg: roundKg(lot.lostKg + missingKg),
      };
    }
    if (nextReturn.rest === "close") {
      return {
        closedAt: nowIso,
        lostCones: lot.lostCones,
        lostKg: lot.lostKg,
      };
    }
    return {
      closedAt: null,
      lostCones: lot.lostCones,
      lostKg: lot.lostKg,
    };
  }
  return {
    closedAt: nextReturn.rest === "pending" ? null : nowIso,
    lostCones: lot.lostCones,
    lostKg: lot.lostKg,
  };
}

/**
 * Recalculates a lot's closedAt and lost counts after one of its returns is
 * edited or deleted.
 *
 * When `rest` is omitted, the lot keeps its current open/closed state:
 * - A changed note, date or quantity never reopens a lot closed with
 *   `rest: "close"`.
 * - A lot reopened by hand stays open until the next return or explicit `rest`.
 * When `rest` is supplied, the lot's open/closed and lost counts are computed
 * from `rest` against the updated returns.
 */
export function recalculateLotAfterReturnChange(
  lot: Pick<
    LotCalcInput,
    "sentCones" | "sentKg" | "closedAt" | "lostCones" | "lostKg"
  >,
  returns: readonly LotReturnInput[],
  nowIso: string,
  rest?: ReturnRestMode,
): { closedAt: string | null; lostCones: number; lostKg: number } {
  if (!returns.length) {
    return { closedAt: null, lostCones: 0, lostKg: 0 };
  }
  const hasUncounted = returns.some((ret) => isReturnUncounted(lot, ret));
  const returnedCones = returns.reduce((sum, ret) => sum + (ret.cones ?? 0), 0);
  const returnedKg = roundKg(
    returns.reduce((sum, ret) => sum + (ret.kg ?? 0), 0),
  );
  const hasAnyKgReturn = returns.some((ret) => ret.kg !== null);

  if (rest !== undefined) {
    if (hasUncounted) {
      return { closedAt: lot.closedAt ?? nowIso, lostCones: 0, lostKg: 0 };
    }
    if (lot.sentCones !== null) {
      const missing = Math.round(lot.sentCones - returnedCones);
      if (missing <= 0) {
        return { closedAt: lot.closedAt ?? nowIso, lostCones: 0, lostKg: 0 };
      }
      if (rest === "lost") {
        const lostKg =
          lot.sentKg !== null && hasAnyKgReturn
            ? roundKg(Math.max(0, lot.sentKg - returnedKg))
            : 0;
        return { closedAt: lot.closedAt ?? nowIso, lostCones: missing, lostKg };
      }
      if (rest === "close") {
        return { closedAt: lot.closedAt ?? nowIso, lostCones: 0, lostKg: 0 };
      }
      return { closedAt: null, lostCones: 0, lostKg: 0 };
    }
    if (lot.sentKg !== null) {
      const missingKg = roundKg(lot.sentKg - returnedKg);
      if (missingKg <= KG_EPSILON) {
        return { closedAt: lot.closedAt ?? nowIso, lostCones: 0, lostKg: 0 };
      }
      if (rest === "lost") {
        return {
          closedAt: lot.closedAt ?? nowIso,
          lostCones: 0,
          lostKg: missingKg,
        };
      }
      if (rest === "close") {
        return { closedAt: lot.closedAt ?? nowIso, lostCones: 0, lostKg: 0 };
      }
      return { closedAt: null, lostCones: 0, lostKg: 0 };
    }
    return {
      closedAt: rest === "pending" ? null : (lot.closedAt ?? nowIso),
      lostCones: 0,
      lostKg: 0,
    };
  }

  // No explicit `rest`: preserve current open/closed state strictly.
  if (lot.closedAt === null) {
    return { closedAt: null, lostCones: 0, lostKg: 0 };
  }
  if (hasUncounted) {
    return { closedAt: lot.closedAt, lostCones: 0, lostKg: 0 };
  }
  if (lot.lostCones > 0 || lot.lostKg > 0) {
    if (lot.sentCones !== null) {
      const missing = Math.max(0, Math.round(lot.sentCones - returnedCones));
      const lostKg =
        missing > 0 && lot.sentKg !== null && hasAnyKgReturn
          ? roundKg(Math.max(0, lot.sentKg - returnedKg))
          : 0;
      return { closedAt: lot.closedAt, lostCones: missing, lostKg };
    }
    if (lot.sentKg !== null) {
      const missingKg = roundKg(Math.max(0, lot.sentKg - returnedKg));
      return {
        closedAt: lot.closedAt,
        lostCones: 0,
        lostKg: missingKg <= KG_EPSILON ? 0 : missingKg,
      };
    }
  }
  return { closedAt: lot.closedAt, lostCones: 0, lostKg: 0 };
}

/**
 * A lot after one of its returns was taken away. What that return had counted
 * is missing again, and missing cones are pending until someone marks them as
 * lost. An uncounted return that stays keeps the lot closed.
 */
export const recalculateLotAfterReturnDeleted = (
  lot: Parameters<typeof recalculateLotAfterReturnChange>[0],
  returns: readonly LotReturnInput[],
  nowIso: string,
) =>
  recalculateLotAfterReturnChange(
    lot,
    returns,
    nowIso,
    lot.closedAt === null ? undefined : "pending",
  );

/**
 * A lot with returns whose sent cones or weight were corrected. A loss is
 * counted again. A lot that closed because everything was back opens when more
 * was sent, and an open one closes when nothing is missing any more.
 */
export function recalculateLotAfterSentChange(
  before: Parameters<typeof recalculateLotAfterReturnChange>[0],
  sent: Pick<LotCalcInput, "sentCones" | "sentKg">,
  returns: readonly LotReturnInput[],
  nowIso: string,
): { closedAt: string | null; lostCones: number; lostKg: number } {
  const { closedAt, lostCones, lostKg } = before;
  if (
    !returns.length ||
    (before.sentCones === sent.sentCones && before.sentKg === sent.sentKg)
  )
    return { closedAt, lostCones, lostKg };
  const was = computeLotState(
    { ...before, closedAt: null, rejectsRemovedCones: 0 },
    returns,
  );
  const wasComplete =
    !lostCones && !lostKg && !(was.pendingCones ?? was.pendingKg);
  return recalculateLotAfterReturnChange(
    { ...before, ...sent },
    returns,
    nowIso,
    was.counted && wasComplete === (closedAt !== null) ? "pending" : undefined,
  );
}

/**
 * Splits a numeric lot quantity among its allocations using largest remainder.
 * Uses each allocation's cones when all are known and positive; otherwise splits
 * equally.
 */
export function splitLotAmongAllocations(
  total: number,
  allocations: readonly Pick<LotAllocationInput, "cones">[],
  mode: "int" | "kg" = "int",
): number[] {
  const n = allocations.length;
  if (n === 0) return [];
  if (n === 1) return [mode === "kg" ? roundKg(total) : Math.round(total)];

  const allKnownPositive = allocations.every(
    (alloc) => alloc.cones !== null && alloc.cones > 0,
  );
  const weights = allKnownPositive
    ? allocations.map((alloc) => alloc.cones ?? 0)
    : allocations.map(() => 1);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  if (totalWeight <= 0) {
    return allocations.map(() => 0);
  }

  const sign = total < 0 ? -1 : 1;
  const scale = mode === "kg" ? 1000 : 1;
  const units = Math.round(Math.abs(total) * scale);

  const exact = weights.map((weight) => (units * weight) / totalWeight);
  const floored = exact.map((value) => Math.floor(value));
  let remainder = units - floored.reduce((sum, value) => sum + value, 0);

  const order = exact
    .map((value, index) => ({ index, frac: value - (floored[index] ?? 0) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);

  for (let i = 0; i < remainder; i++) {
    const target = order[i % order.length];
    if (target) floored[target.index] = (floored[target.index] ?? 0) + 1;
  }

  return floored.map((value) =>
    mode === "kg" ? roundKg((sign * value) / scale) : sign * value,
  );
}

/**
 * Computes progress for one order.
 * - `sent` excludes re-dye lots so re-dyeing never counts twice.
 * - `good`, `pending`, `rejected` and `lost` include re-dye lots.
 * - Shared lots split by largest remainder (cones, or equal when unknown).
 */
export function computeOrderRowProgress(
  orderId: string,
  input: OrderRowProgressInput,
): OrderRowProgress {
  let sentCones = 0;
  let sentKg = 0;
  let pendingCones = 0;
  let pendingKg = 0;
  let goodCones = 0;
  let goodKg = 0;
  let rejectedCones = 0;
  let rejectedOpenCones = 0;
  let lostCones = 0;
  let lostKg = 0;
  let counted = true;
  let hasReturn = false;
  let hasOpenLot = false;

  for (const lot of input.lots) {
    const indices: number[] = [];
    lot.allocations.forEach((alloc, idx) => {
      if (alloc.orderId === orderId) indices.push(idx);
    });
    if (!indices.length) continue;

    const state = computeLotState(lot, lot.returns, lot.redyedFromCones ?? 0);
    if (!state.isClosed) hasOpenLot = true;
    if (state.hasReturn) hasReturn = true;
    if (!state.counted) counted = false;

    const pickInt = (total: number) => {
      const shares = splitLotAmongAllocations(total, lot.allocations, "int");
      return indices.reduce((sum, idx) => sum + (shares[idx] ?? 0), 0);
    };
    const pickKg = (total: number) => {
      const shares = splitLotAmongAllocations(total, lot.allocations, "kg");
      return indices.reduce((sum, idx) => sum + (shares[idx] ?? 0), 0);
    };

    if (!lot.isRedye) {
      if (lot.sentCones !== null) sentCones += pickInt(lot.sentCones);
      if (lot.sentKg !== null) sentKg += pickKg(lot.sentKg);
    }
    if (state.pendingCones !== null)
      pendingCones += pickInt(state.pendingCones);
    if (state.pendingKg !== null) pendingKg += pickKg(state.pendingKg);
    if (state.goodCones !== null) goodCones += pickInt(state.goodCones);
    if (state.goodKg !== null) goodKg += pickKg(state.goodKg);
    if (state.rejectedCones > 0) rejectedCones += pickInt(state.rejectedCones);
    if (state.availableRejectsCones > 0) {
      rejectedOpenCones += pickInt(state.availableRejectsCones);
    }
    if (lot.lostCones > 0) lostCones += pickInt(lot.lostCones);
    if (lot.lostKg > 0) lostKg += pickKg(lot.lostKg);
  }

  let deliveredCones = 0;
  let deliveredKg = 0;
  for (const line of input.deliveries) {
    deliveredCones += Math.round(line.cones ?? 0);
    deliveredKg += line.netKg || 0;
  }

  const sentConesRounded = Math.round(sentCones);
  const sentKgRounded = roundKg(sentKg);
  const goodConesRounded = Math.round(goodCones);
  const goodKgRounded = roundKg(goodKg);
  const deliveredConesRounded = Math.round(deliveredCones);
  const deliveredKgRounded = roundKg(deliveredKg);

  // A row with delivery but no job work is not "to send" for the delivered part.
  const toSendCones =
    input.orderedCones !== null && input.orderedCones > 0
      ? Math.max(
          0,
          Math.round(
            input.orderedCones -
              Math.max(sentConesRounded, deliveredConesRounded),
          ),
        )
      : null;
  const toSendKg =
    input.orderedKg !== null && input.orderedKg > 0
      ? roundKg(
          Math.max(
            0,
            input.orderedKg - Math.max(sentKgRounded, deliveredKgRounded),
          ),
        )
      : null;

  const uncountedShortCones =
    !counted &&
    hasReturn &&
    sentConesRounded > 0 &&
    deliveredConesRounded < sentConesRounded;
  const uncountedShortKg =
    !counted &&
    hasReturn &&
    sentKgRounded > 0 &&
    deliveredKgRounded < sentKgRounded - KG_EPSILON;

  const readyCones = uncountedShortCones
    ? null
    : Math.max(0, Math.round(goodConesRounded - deliveredConesRounded));
  const readyKg = uncountedShortKg
    ? null
    : roundKg(Math.max(0, goodKgRounded - deliveredKgRounded));

  return {
    orderedCones: input.orderedCones,
    orderedKg: input.orderedKg,
    sentCones: sentConesRounded,
    sentKg: sentKgRounded,
    toSendCones,
    toSendKg,
    pendingCones: Math.round(pendingCones),
    pendingKg: roundKg(pendingKg),
    goodCones: goodConesRounded,
    goodKg: goodKgRounded,
    readyCones,
    readyKg,
    rejectedCones: Math.round(rejectedCones),
    rejectedOpenCones: Math.round(rejectedOpenCones),
    lostCones: Math.round(lostCones),
    lostKg: roundKg(lostKg),
    deliveredCones: deliveredConesRounded,
    deliveredKg: deliveredKgRounded,
    counted,
    hasReturn,
    hasOpenLot,
  };
}

/**
 * Non-exclusive need flags for an order row (contract Section 9).
 * A row can need several things at once (e.g. partly unsent, partly at a
 * worker, partly ready). All flags are false when finished or cancelled.
 */
export function orderRowNeeds(
  status: string,
  progress: OrderRowProgress,
): OrderRowNeeds {
  if (status === "cancelled" || status === "completed") {
    return { toSend: false, atWorker: false, ready: false };
  }
  const hasOrderedCones =
    progress.orderedCones !== null && progress.orderedCones > 0;
  const hasOrderedKg = progress.orderedKg !== null && progress.orderedKg > 0;
  const toSend = hasOrderedCones
    ? (progress.toSendCones ?? 0) > 0
    : hasOrderedKg
      ? (progress.toSendKg ?? 0) > KG_EPSILON
      : progress.sentCones === 0 &&
        progress.sentKg <= KG_EPSILON &&
        progress.deliveredCones === 0 &&
        progress.deliveredKg <= KG_EPSILON &&
        !progress.hasOpenLot &&
        !progress.hasReturn;

  const atWorker = progress.hasOpenLot;

  const uncountedShort =
    !progress.counted &&
    progress.hasReturn &&
    ((progress.sentCones > 0 && progress.deliveredCones < progress.sentCones) ||
      (progress.sentCones === 0 &&
        progress.sentKg > 0 &&
        progress.deliveredKg < progress.sentKg - KG_EPSILON));
  const ready =
    (progress.readyCones !== null && progress.readyCones > 0) ||
    (progress.readyKg !== null && progress.readyKg > KG_EPSILON) ||
    uncountedShort;

  return { toSend, atWorker, ready };
}

/**
 * Row's single main next step (contract Section 9):
 * 1. cancelled
 * 2. finished (completed)
 * 3. ready
 * 4. at_worker
 * 5. not_sent
 */
export function computeOrderRowStage(
  status: string,
  progress: OrderRowProgress,
): OrderRowStage {
  if (status === "cancelled") return "cancelled";
  if (status === "completed") return "finished";
  const needs = orderRowNeeds(status, progress);
  if (needs.ready) return "ready";
  if (needs.atWorker) return "at_worker";
  return "not_sent";
}

/**
 * Delivery challan finish suggestion (contract Section 4):
 * - something still at a job worker for the row -> keep
 * - delivered at or above ordered -> finish
 * - all returns counted and delivered at or above good -> finish, or ask when
 *   the order has no quantity, as more of it may still be wanted
 * - an uncounted return and delivered below sent -> ask
 * - otherwise keep
 */
export function suggestFinished(
  progress: OrderRowProgress,
): SuggestFinishedAction {
  if (
    progress.hasOpenLot ||
    progress.pendingCones > 0 ||
    (progress.orderedCones === null &&
      progress.sentCones === 0 &&
      progress.pendingKg > KG_EPSILON)
  ) {
    return "keep";
  }
  if (
    progress.orderedCones !== null &&
    progress.orderedCones > 0 &&
    progress.deliveredCones >= progress.orderedCones
  ) {
    return "finish";
  }
  if (
    (progress.orderedCones === null || progress.orderedCones === 0) &&
    progress.orderedKg !== null &&
    progress.orderedKg > 0 &&
    progress.deliveredKg >= progress.orderedKg - KG_EPSILON
  ) {
    return "finish";
  }
  if (progress.hasReturn && progress.counted) {
    const delivered =
      progress.orderedCones || progress.orderedKg ? "finish" : "ask";
    if (
      progress.goodCones > 0 &&
      progress.deliveredCones >= progress.goodCones
    ) {
      return delivered;
    }
    if (
      progress.goodCones === 0 &&
      progress.goodKg > 0 &&
      progress.deliveredKg >= progress.goodKg - KG_EPSILON
    ) {
      return delivered;
    }
  }
  if (progress.hasReturn && !progress.counted) {
    if (
      progress.sentCones > 0 &&
      progress.deliveredCones < progress.sentCones
    ) {
      return "ask";
    }
    if (
      progress.sentCones === 0 &&
      progress.sentKg > 0 &&
      progress.deliveredKg < progress.sentKg - KG_EPSILON
    ) {
      return "ask";
    }
  }
  return "keep";
}

/**
 * Groups ticked order rows into suggested job work lots: rows sharing the same
 * denier (trimmed, case-insensitive), colorId and jobWorkerId become ONE lot
 * whose allocations keep each row's cones.
 */
export function lotsFromOrderRows(
  rows: readonly OrderRowInputForLot[],
): SuggestedLot[] {
  const groups = new Map<string, SuggestedLot>();
  for (const row of rows) {
    const denier = row.denier.trim();
    const colorId = row.colorId || null;
    const jobWorkerId = row.jobWorkerId || null;
    const key = `${denier.toLowerCase()}|${colorId ?? ""}|${jobWorkerId ?? ""}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        denier,
        colorId,
        colorLabel: colorId ? row.colorLabel.trim() : "",
        jobWorkerId,
        totalCones: null,
        totalKg: null,
        allocations: [],
      };
      groups.set(key, group);
    }
    group.allocations.push({
      orderId: row.orderId,
      orderNo: row.orderNo,
      partyName: row.partyName,
      cones: row.targetCones,
    });
    if (row.targetCones !== null) {
      group.totalCones = Math.round((group.totalCones ?? 0) + row.targetCones);
    }
    if (row.targetKg !== null) {
      group.totalKg = roundKg((group.totalKg ?? 0) + row.targetKg);
    }
  }
  return [...groups.values()];
}
