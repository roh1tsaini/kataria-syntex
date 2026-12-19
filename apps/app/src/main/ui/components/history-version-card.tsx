import {
  memo,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { ChevronDown, RotateCcw } from "lucide-react";
import { fmtRelativeTime } from "@kataria-syntex/app-core/format-date";
import type { HistoryKind } from "@kataria-syntex/shared/business";
import { HistoryComparison } from "./history-comparison";
import type { DiffField } from "./history-diff";
import { LoadingButton } from "./loading-button";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { useTooltip } from "./ui/tooltip";
import { ExpandCollapse } from "./ui/motion-helpers";
import "./history-diff.css";

const KIND_LABEL: Record<HistoryKind, string> = {
  create: "Created",
  edit: "Edited",
  delete: "Deleted",
  restore: "Restored",
};

const KIND_BADGE = {
  create: "success",
  edit: "outline",
  delete: "destructive",
  restore: "secondary",
} satisfies Record<HistoryKind, ComponentProps<typeof Badge>["variant"]>;

const LONG_PRESS_MS = 400;
const MOVE_CANCEL_PX = 8;

/**
 * Relative time with the exact timestamp on the app's own tooltip (hover and
 * keyboard focus) and on touch long-press or keyboard activation.
 */
function HistoryTimestamp({ at }: { at: string }) {
  const [showExact, setShowExact] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startPos = useRef<{ x: number; y: number } | null>(null);
  const longPressed = useRef(false);

  const { text: relative, exact } = fmtRelativeTime(at, {
    freshLabel: "just now",
  });
  // The styled tooltip replaces the native title; its handlers compose with
  // the long-press handlers below, which stay in charge of touch.
  const tooltip = useTooltip(exact);

  const clearTimer = () => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    startPos.current = null;
  };

  // A pending long press never fires once the row leaves the page or the
  // control loses focus.
  useEffect(() => clearTimer, []);

  return (
    <button
      type="button"
      className="history-time-trigger"
      aria-label={`${relative}, ${exact}`}
      aria-pressed={showExact}
      {...tooltip}
      onBlur={() => {
        tooltip.onBlur();
        clearTimer();
      }}
      onPointerDown={(event) => {
        tooltip.onPointerDown();
        if (event.pointerType === "mouse") return;
        longPressed.current = false;
        clearTimer();
        startPos.current = { x: event.clientX, y: event.clientY };
        timer.current = setTimeout(() => {
          longPressed.current = true;
          setShowExact((current) => !current);
        }, LONG_PRESS_MS);
      }}
      onPointerMove={(event) => {
        tooltip.onPointerMove(event);
        if (!startPos.current) return;
        const dx = event.clientX - startPos.current.x;
        const dy = event.clientY - startPos.current.y;
        if (Math.hypot(dx, dy) > MOVE_CANCEL_PX) clearTimer();
      }}
      onPointerUp={() => {
        tooltip.onPointerUp();
        clearTimer();
      }}
      onPointerCancel={() => {
        tooltip.onPointerCancel();
        clearTimer();
      }}
      onClick={(event) => {
        if (longPressed.current) {
          longPressed.current = false;
          return;
        }
        if (event.detail === 0 || showExact)
          setShowExact((current) => !current);
      }}
    >
      <time dateTime={at}>{showExact ? exact : relative}</time>
    </button>
  );
}

/**
 * Shared version card for record change history (orders, job work, masters):
 * version title, kind/current badges, relative timestamp with exact hover &
 * long-press, animated expand/collapse (newest open by default), inline diff,
 * and one Restore action for older versions.
 */
export const HistoryVersionCard = memo(function HistoryVersionCard({
  version,
  kind,
  at,
  byName,
  isCurrent,
  before,
  after,
  canRestore,
  restoring,
  mutationPending,
  onRestore,
}: {
  version: number;
  kind: HistoryKind;
  at: string;
  byName: string;
  isCurrent: boolean;
  before: DiffField[] | null | undefined;
  after: DiffField[];
  canRestore: boolean;
  restoring: boolean;
  mutationPending: boolean;
  onRestore: (version: number) => void;
}) {
  const panelId = useId();
  const [open, setOpen] = useState(isCurrent);

  return (
    <li className="history-version">
      <div className="history-version-header">
        <div className="flex flex-wrap items-center gap-(--space-inline)">
          <span className="text-(length:--text-body) font-semibold text-foreground">
            Version {version}
          </span>
          <Badge variant={KIND_BADGE[kind]}>{KIND_LABEL[kind]}</Badge>
          {isCurrent && <Badge variant="default">Current</Badge>}
          <div className="ml-auto">
            <HistoryTimestamp at={at} />
          </div>
        </div>
        <div className="mt-(--space-unit) flex flex-wrap items-center justify-between gap-(--space-inline)">
          <p className="min-w-0 text-(length:--text-meta) wrap-anywhere text-muted-foreground">
            {byName}
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            onClick={() => setOpen((current) => !current)}
          >
            <span>{open ? "Hide details" : "Show details"}</span>
            <ChevronDown
              className="history-version-chevron"
              data-open={open || undefined}
              aria-hidden
            />
          </Button>
        </div>
      </div>

      <ExpandCollapse id={panelId} open={open} unmountWhenClosed>
        <div className="history-version-body">
          <HistoryComparison
            before={before}
            after={after}
            created={kind === "create"}
          />

          {!isCurrent && canRestore && (
            <div className="mt-(--surface-padding) flex justify-end border-t border-border pt-(--surface-padding)">
              <LoadingButton
                variant="outline"
                size="sm"
                onClick={() => onRestore(version)}
                disabled={mutationPending}
                loading={restoring}
                aria-label={`Restore version ${version}`}
              >
                <RotateCcw aria-hidden />
                <span>Restore</span>
              </LoadingButton>
            </div>
          )}
        </div>
      </ExpandCollapse>
    </li>
  );
});
