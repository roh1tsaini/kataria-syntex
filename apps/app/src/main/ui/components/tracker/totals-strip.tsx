import { fmtInt } from "@kataria-syntex/shared/format";
import { TextBar } from "@/ui/components/motion";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { Button } from "@/ui/components/ui/button";
import "./tracker.css";

export type TrackerView = "orders" | "workers" | "noOrder";

export type TotalItem = {
  label: string;
  primary?: string;
  secondary?: string | null;
  muted?: boolean;
  tone?: "reject" | "lost";
};

/** The figures the By order view totals, in their order on the strip. */
export const TRACKER_ORDER_TOTALS: readonly TotalItem[] = [
  "Ordered",
  "Sent",
  "Good",
  "Rejected",
  "Lost",
  "Delivered",
  "Left",
  "Weight diff",
].map((label) => ({ label }));

/** The figures the No order view totals, in their order on the strip. */
export const TRACKER_NO_ORDER_TOTALS: readonly TotalItem[] = [
  "Sent",
  "Good",
  "Rejected",
  "Lost",
  "Delivered",
  "Weight diff",
].map((label) => ({ label }));

/** The figures the By job worker view totals, in their order on the strip. */
export const TRACKER_WORKER_TOTALS: readonly TotalItem[] = [
  "Sent",
  "Good",
  "Rejected",
  "Lost",
  "Still there",
  "Weight diff",
].map((label) => ({ label }));

export function trackerTotalsForView(view: TrackerView): readonly TotalItem[] {
  if (view === "workers") return TRACKER_WORKER_TOTALS;
  if (view === "noOrder") return TRACKER_NO_ORDER_TOTALS;
  return TRACKER_ORDER_TOTALS;
}

/**
 * Tracker's totals. Every figure keeps its own line and a kg line under it,
 * filled or not, so the strip has one height while loading, when empty and
 * with any mix of cones and kg.
 */
export function TotalsStrip({
  items,
  label,
  loading,
  stale = false,
}: {
  items: readonly TotalItem[];
  label: string;
  loading: boolean;
  stale?: boolean;
}) {
  return (
    <div
      className="tracker-totals"
      data-stale={stale ? "" : undefined}
      aria-busy={loading || stale || undefined}
    >
      <dl className="tracker-totals-grid" aria-label={label}>
        {items.map((item) => (
          <div
            key={item.label}
            className="tracker-total-cell"
            data-tone={loading ? undefined : item.tone}
          >
            <dt className="tracker-total-label">{item.label}</dt>
            <dd
              className="tracker-total-value"
              data-muted={!loading && item.muted ? "true" : undefined}
            >
              {loading ? <TextBar className="w-12" /> : item.primary}
            </dd>
            <dd className="tracker-total-kg">
              {loading ? (
                <TextBar className="w-10" />
              ) : (
                (item.secondary ?? "\u00a0")
              )}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const VIEWS: readonly { id: TrackerView; label: string }[] = [
  { id: "orders", label: "By order" },
  { id: "workers", label: "By job worker" },
  { id: "noOrder", label: "No order" },
];

/** Tracker's three views; `onChange` is left out while the page loads. */
export function TrackerViewSwitch({
  value,
  noOrderCount,
  onChange,
}: {
  value: TrackerView;
  noOrderCount?: number;
  onChange?: (next: TrackerView) => void;
}) {
  return (
    <SlidingChoiceGroup
      role="group"
      aria-label="Tracker view"
      className="register-view-choices segmented-choice tracker-mode-switch"
    >
      {VIEWS.map((view) => (
        <Button
          key={view.id}
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={value === view.id}
          data-choice-item=""
          disabled={!onChange}
          onClick={() => onChange?.(view.id)}
        >
          <SlidingChoiceIndicator active={value === view.id} />
          {view.label}
          {view.id === "noOrder" && (
            <span className="tracker-tab-count">
              {noOrderCount === undefined ? "\u2007" : fmtInt(noOrderCount)}
            </span>
          )}
        </Button>
      ))}
    </SlidingChoiceGroup>
  );
}
