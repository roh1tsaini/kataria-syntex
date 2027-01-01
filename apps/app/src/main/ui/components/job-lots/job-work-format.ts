/**
 * Plain formatting helpers for job work lots, counts and states.
 * Unknown values stay blank/dash and are never printed as zero.
 */
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { UNCOUNTED_RETURN_LABEL } from "@kataria-syntex/shared/flow-core";
import type {
  JobWorkLotStateRecord,
  JobWorkRecord,
  JobWorkWorkerSummary,
} from "@kataria-syntex/shared/job-work-flow";

/**
 * Uncounted quantity returned to a job worker so sent vs good + rejected +
 * lost + still there visibly adds up.
 */
export function workerUncountedText(
  worker: Pick<
    JobWorkWorkerSummary,
    | "sentCones"
    | "sentKg"
    | "goodCones"
    | "goodKg"
    | "rejectedCones"
    | "rejectedKg"
    | "lostCones"
    | "lostKg"
    | "pendingCones"
    | "pendingKg"
    | "uncountedLots"
  >,
): string | null {
  if (worker.uncountedLots <= 0) return null;
  const uncountedCones = Math.max(
    0,
    Math.round(
      worker.sentCones -
        worker.goodCones -
        worker.rejectedCones -
        worker.lostCones -
        worker.pendingCones,
    ),
  );
  if (uncountedCones > 0) {
    return `${fmtInt(uncountedCones)} not counted`;
  }
  const uncountedKg = Math.max(
    0,
    Math.round(
      (worker.sentKg -
        worker.goodKg -
        worker.rejectedKg -
        worker.lostKg -
        worker.pendingKg) *
        1000,
    ) / 1000,
  );
  if (uncountedKg > 0.0005) {
    return `${fmtKg(uncountedKg)} kg not counted`;
  }
  return `${fmtInt(worker.uncountedLots)} not counted`;
}

/** Shows a color name when set, otherwise a quiet dash (never a word). */
export function lotColorText(colorLabel: string | null | undefined): string {
  const trimmed = colorLabel?.trim() ?? "";
  return trimmed || "-";
}

/** Shows lot number with "Lot " prefix when present. */
export function lotLabel(lotNo: string | null | undefined): string {
  const trimmed = lotNo?.trim() ?? "";
  return trimmed ? `Lot ${trimmed}` : "Lot";
}

/** What a job work record is called: its challan, or its lots without one. */
export function jobWorkName({
  makeChallan,
  challanNo,
  lots,
}: Pick<JobWorkRecord, "makeChallan" | "challanNo"> & {
  lots: readonly { lotNo: string }[];
}): string {
  if (makeChallan && challanNo) return challanNo;
  const numbers = lots.map((lot) => lot.lotNo.trim()).filter(Boolean);
  if (!numbers.length) return "Job work";
  return `${numbers.length > 1 ? "Lots" : "Lot"} ${numbers.join(", ")}`;
}

/** Joins lot number, optional color (omitted when blank), and denier cleanly. */
export function lotTitleText(
  lotNo: string | null | undefined,
  colorLabel: string | null | undefined,
  denier?: string | null,
): string {
  const parts = [lotLabel(lotNo)];
  const color = colorLabel?.trim();
  if (color) parts.push(color);
  const d = denier?.trim();
  if (d) parts.push(d);
  return parts.join(" · ");
}

/** Formats cones primary, kg secondary. Returns null when both are unknown. */
function formatQtyPair(
  cones: number | null | undefined,
  kg: number | null | undefined,
): string | null {
  const parts: string[] = [];
  if (cones !== null && cones !== undefined) {
    parts.push(`${fmtInt(cones)} ${cones === 1 ? "cone" : "cones"}`);
  }
  if (kg !== null && kg !== undefined) {
    parts.push(`${fmtKg(kg)} kg`);
  }
  return parts.length ? parts.join(" · ") : null;
}

/** Formats sent quantity, using a quiet dash only when neither is known. */
export function formatSentQty(
  lot: Pick<JobWorkLotStateRecord, "sentCones" | "sentKg">,
): string {
  return formatQtyPair(lot.sentCones, lot.sentKg) ?? "-";
}

/** Formats returned good quantity or "X not counted" / "Returned, not counted". */
export function formatReturnedQty(
  lot: Pick<
    JobWorkLotStateRecord,
    | "hasReturn"
    | "counted"
    | "goodCones"
    | "goodKg"
    | "returnedCones"
    | "returnedKg"
  > &
    Partial<
      Pick<
        JobWorkLotStateRecord,
        | "sentCones"
        | "sentKg"
        | "rejectedCones"
        | "rejectedKg"
        | "lostCones"
        | "lostKg"
        | "pendingCones"
        | "pendingKg"
      >
    >,
): string {
  if (!lot.hasReturn) return "-";
  const uncountedCones =
    !lot.counted && lot.sentCones !== null && lot.sentCones !== undefined
      ? Math.max(
          0,
          Math.round(
            lot.sentCones -
              (lot.goodCones ?? 0) -
              (lot.rejectedCones ?? 0) -
              (lot.lostCones ?? 0) -
              (lot.pendingCones ?? 0),
          ),
        )
      : 0;
  const uncountedKg =
    !lot.counted &&
    uncountedCones === 0 &&
    lot.sentKg !== null &&
    lot.sentKg !== undefined
      ? Math.max(
          0,
          Math.round(
            (lot.sentKg -
              (lot.goodKg ?? 0) -
              (lot.rejectedKg ?? 0) -
              (lot.lostKg ?? 0) -
              (lot.pendingKg ?? 0)) *
              1000,
          ) / 1000,
        )
      : 0;
  const uncountedText =
    uncountedCones > 0
      ? `${fmtInt(uncountedCones)} not counted`
      : uncountedKg > 0.0005
        ? `${fmtKg(uncountedKg)} kg not counted`
        : null;

  if (!lot.counted && lot.returnedCones === null && lot.returnedKg === null) {
    return uncountedText ?? UNCOUNTED_RETURN_LABEL;
  }
  const cones = lot.goodCones ?? lot.returnedCones;
  const kg = lot.goodKg ?? lot.returnedKg;
  const qty = formatQtyPair(cones, kg);
  if (qty && uncountedText) return `${qty} · ${uncountedText}`;
  return qty ?? uncountedText ?? UNCOUNTED_RETURN_LABEL;
}

/** Formats the lot's live state in plain words with the matching Badge tone. */
export function lotStateBadge(lot: JobWorkLotStateRecord): {
  label: string;
  variant: "secondary" | "warning" | "success" | "destructive" | "info";
} {
  if (lot.state === "returned") {
    if (!lot.counted) {
      return { label: UNCOUNTED_RETURN_LABEL, variant: "info" };
    }
    if (lot.lostCones > 0) {
      return {
        label: `Returned · ${fmtInt(lot.lostCones)} lost`,
        variant: "warning",
      };
    }
    return { label: "Returned", variant: "success" };
  }
  if (lot.state === "partial") {
    if (lot.pendingCones !== null && lot.pendingCones > 0) {
      return {
        label: `Partly back · ${fmtInt(lot.pendingCones)} left`,
        variant: "warning",
      };
    }
    if (lot.pendingKg !== null && lot.pendingKg > 0) {
      return {
        label: `Partly back · ${fmtKg(lot.pendingKg)} kg left`,
        variant: "warning",
      };
    }
    return { label: "Partly returned", variant: "warning" };
  }
  if (lot.pendingCones !== null && lot.pendingCones > 0) {
    return {
      label: `With job worker`,
      variant: "secondary",
    };
  }
  return { label: "With job worker", variant: "secondary" };
}

/** Formats party & order labels from lot allocations. */
export function lotOrderSummary(
  allocations: JobWorkLotStateRecord["allocations"],
): string {
  if (!allocations.length) return "No order";
  return allocations
    .map((alloc) => {
      const party = alloc.partyName || "Order";
      const order = alloc.orderNo ? ` ${alloc.orderNo}` : "";
      const cones =
        alloc.cones !== null && alloc.cones !== undefined
          ? ` (${fmtInt(alloc.cones)})`
          : "";
      return `${party}${order}${cones}`;
    })
    .join(", ");
}

/** Parses optional non-negative whole cones from text; returns null when blank. */
export function parseOptionalWhole(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return Number.NaN;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) ? num : Number.NaN;
}

/** Parses optional non-negative kg (up to 3 decimals) from text; returns null when blank. */
export function parseOptionalKg(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (!/^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/.test(trimmed)) return Number.NaN;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : Number.NaN;
}
