import { TextBar } from "@/ui/components/motion";
import { ChipCount } from "@/ui/components/register-chrome";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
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

/** Tracker's three view chips; `onChange` is left out while the page loads. */
export function TrackerViewChips({
  value,
  noOrderCount,
  onChange,
}: {
  value: TrackerView;
  noOrderCount?: number;
  onChange?: (next: TrackerView) => void;
}) {
  const stripRef = useSectionChipsScroll(value);
  return (
    <div
      ref={stripRef}
      role="group"
      aria-label="Tracker view"
      className="section-chips register-section-chips"
    >
      {VIEWS.map((view) =>
        onChange ? (
          <button
            key={view.id}
            type="button"
            className="section-chip"
            aria-pressed={value === view.id}
            onClick={() => onChange(view.id)}
          >
            <span>{view.label}</span>
            {view.id === "noOrder" && <ChipCount value={noOrderCount} />}
          </button>
        ) : (
          <span
            key={view.id}
            className="section-chip"
            aria-current={value === view.id ? "page" : undefined}
          >
            <span>{view.label}</span>
            {view.id === "noOrder" && <ChipCount value={noOrderCount} />}
          </span>
        ),
      )}
    </div>
  );
}
