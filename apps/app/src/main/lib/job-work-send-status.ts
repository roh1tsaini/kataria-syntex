import { fmtKg } from "@kataria-syntex/shared/format";
import { roundKg3 } from "@kataria-syntex/shared/challan-core";
import type { JobWorkSendRecord } from "@kataria-syntex/shared/challan";

/** The one pending badge every send list and detail shows. */
export function sendStatus(record: JobWorkSendRecord): {
  label: string;
  variant: "info" | "warning" | "success" | "secondary";
} {
  if (record.closedManually) return { label: "Closed", variant: "secondary" };
  if (record.pendingStatus === "completed")
    return { label: "Received", variant: "success" };
  if (record.pendingStatus === "partial")
    return { label: "Partial", variant: "warning" };
  return { label: "Pending", variant: "info" };
}

export function jobWorkSendPendingKg(record: JobWorkSendRecord): number {
  return roundKg3(
    Math.max(
      0,
      record.totalNetKg -
        ((record.receivedGoodKg ?? 0) + (record.receivedRejectKg ?? 0)),
    ),
  );
}

export function jobWorkSendPendingWarning(
  pendingKg: number,
  closing: boolean,
): string {
  return `${fmtKg(pendingKg)} kg is still pending. You can still ${closing ? "close" : "reopen"} this Job Work Challan.`;
}
