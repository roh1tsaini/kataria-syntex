import { fmtCount } from "@kataria-syntex/shared/format";
import { ReceiptText, Send, Undo2, X } from "lucide-react";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import { Button } from "@/ui/components/ui/button";
import { orderRowSelectionSummary } from "./order-row-helpers";
import type { OrderRowAllowed } from "./order-row-menu";

/**
 * Solid bar for ticked board cards. Every disabled action keeps a visible
 * short reason beside it so staff always know why it cannot run.
 */
export function BoardSelectionBar({
  selectedRows,
  allowed,
  onSend,
  onMarkReturned,
  onDeliver,
  onClear,
}: {
  selectedRows: readonly OrderRowItem[];
  allowed: OrderRowAllowed;
  onSend: () => void;
  onMarkReturned: () => void;
  onDeliver: () => void;
  onClear: () => void;
}) {
  if (selectedRows.length === 0) return null;
  const summary = orderRowSelectionSummary(selectedRows);
  const label = fmtCount(summary.count, "row", "rows");
  const disabledReasons = [
    allowed.send && !summary.send.enabled ? summary.send.reason : null,
    allowed.returns && !summary.markReturned.enabled
      ? summary.markReturned.reason
      : null,
    allowed.deliver && !summary.deliver.enabled ? summary.deliver.reason : null,
  ].filter((reason): reason is string => Boolean(reason));
  const uniqueReasons = [...new Set(disabledReasons)];
  const primaryAction: "send" | "return" | "deliver" =
    allowed.send && summary.send.enabled
      ? "send"
      : allowed.returns && summary.markReturned.enabled
        ? "return"
        : allowed.deliver && summary.deliver.enabled
          ? "deliver"
          : "send";

  return (
    <div
      className="board-selection-bar"
      role="region"
      aria-label="Selected order rows actions"
    >
      <div className="board-selection-summary">
        <span className="board-selection-count">{label} selected</span>
        {uniqueReasons.length > 0 && (
          <p className="board-selection-reason">{uniqueReasons.join(" · ")}</p>
        )}
      </div>
      <div className="board-selection-actions">
        {allowed.send && (
          <>
            <Button
              type="button"
              size="sm"
              variant={primaryAction === "send" ? "default" : "outline"}
              disabled={!summary.send.enabled}
              title={summary.send.reason}
              aria-describedby={
                !summary.send.enabled ? "sel-send-reason" : undefined
              }
              onClick={onSend}
            >
              <Send aria-hidden />
              Send to job work
            </Button>
            {!summary.send.enabled && (
              <span id="sel-send-reason" className="sr-only">
                {summary.send.reason}
              </span>
            )}
          </>
        )}

        {allowed.returns && (
          <>
            <Button
              type="button"
              size="sm"
              variant={primaryAction === "return" ? "default" : "outline"}
              disabled={!summary.markReturned.enabled}
              title={summary.markReturned.reason}
              aria-describedby={
                !summary.markReturned.enabled ? "sel-return-reason" : undefined
              }
              onClick={onMarkReturned}
            >
              <Undo2 aria-hidden />
              Mark returned
            </Button>
            {!summary.markReturned.enabled && (
              <span id="sel-return-reason" className="sr-only">
                {summary.markReturned.reason}
              </span>
            )}
          </>
        )}

        {allowed.deliver && (
          <>
            <Button
              type="button"
              size="sm"
              variant={primaryAction === "deliver" ? "default" : "outline"}
              disabled={!summary.deliver.enabled}
              title={summary.deliver.reason}
              aria-describedby={
                !summary.deliver.enabled ? "sel-deliver-reason" : undefined
              }
              onClick={onDeliver}
            >
              <ReceiptText aria-hidden />
              Make delivery challan
            </Button>
            {!summary.deliver.enabled && (
              <span id="sel-deliver-reason" className="sr-only">
                {summary.deliver.reason}
              </span>
            )}
          </>
        )}

        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label="Clear selection"
          onClick={onClear}
        >
          <X aria-hidden />
          Clear
        </Button>
      </div>
    </div>
  );
}
