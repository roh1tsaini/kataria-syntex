import { memo } from "react";
import { Skeleton } from "@/ui/components/motion";
import { cn } from "@/ui/lib/cn";

type Metric = {
  label: string;
  /** Label used when `value` is `"1"`, for example `"Receipt"` for `"Receipts"`. */
  singular?: string;
  value: string | undefined;
  unit?: string;
  /** Quiet note about the figure, for example "1 cancelled". */
  detail?: string;
  /** The note only explains how the figure is worked out; phone leaves it out. */
  explain?: boolean;
};

/**
 * Shared register summary markup (`<dl>` label/value pairs). Wide layouts
 * render hairline-separated tiles with label, value, unit and optional note;
 * phone layouts render the same figures as a compact value-first line with
 * spaced metric pairs, with the notes that report facts (such as "1
 * cancelled") gathered on one quiet line beneath it.
 */
export const MetricStrip = memo(function MetricStrip({
  metrics,
  label = "Register summary",
  caption,
  filtered = false,
  pending = false,
  className,
}: {
  metrics: Metric[];
  label?: string;
  /** Visible caption naming what the figures cover; omitted when obvious. */
  caption?: string;
  filtered?: boolean;
  /** A refetch is running, so the figures still describe the last criteria. */
  pending?: boolean;
  className?: string;
}) {
  const accessibleLabel = filtered ? `Matching ${label.toLowerCase()}` : label;
  const captionText = filtered ? "Matching" : caption;
  // Shown on phone only, where the per-tile notes are hidden, so each note is
  // read once at every width.
  const phoneNotes = metrics.flatMap(({ detail, explain }) =>
    detail && !explain ? [detail] : [],
  );
  // The stale dim explains figures that are already on screen; a strip still
  // filling with skeleton bars has nothing to dim, and dimming it would read
  // as a darker placeholder than every other skeleton on the page.
  const stale = pending && metrics.some((metric) => metric.value !== undefined);
  return (
    <div
      className={cn("metric-strip", className)}
      data-filtered={filtered ? "" : undefined}
      data-count={metrics.length}
      data-stale={stale ? "" : undefined}
      aria-busy={pending || undefined}
    >
      {captionText && <p className="metric-strip-caption">{captionText}</p>}
      <dl aria-label={accessibleLabel} className="metric-strip-grid">
        {metrics.map(({ label: title, singular, value, unit, detail }) => (
          <div className="metric" key={title}>
            <dt className="metric-label">
              {value === "1" && singular ? singular : title}
            </dt>
            <dd className="metric-value">
              {value === undefined ? (
                // One line tall, matching the loaded value's line box.
                <Skeleton className="h-lh w-20 max-w-full md:w-28" />
              ) : (
                <span>{value}</span>
              )}
              {/* The unit rides in both states, so the loaded figure never
                  widens the line the placeholder left. While the value is a
                  placeholder bar it centres instead of baseline-aligning:
                  an empty bar's baseline is its bottom edge, which would
                  grow the line past the loaded value's height. */}
              {unit && (
                <span
                  className={cn(
                    "metric-unit",
                    value === undefined && "self-center",
                  )}
                >
                  {unit}
                </span>
              )}
            </dd>
            {detail && (
              /* Wide clamps long notes to one line; the full text stays on
                 hover. */
              <dd className="metric-detail" title={detail}>
                {detail}
              </dd>
            )}
          </div>
        ))}
      </dl>
      {phoneNotes.length > 0 ? (
        <p className="metric-strip-notes">{phoneNotes.join(" · ")}</p>
      ) : (
        /* Phone reserves the notes line even when no metric carries a note,
           so the toolbar keeps one fixed position while data loads. CSS
           hides the placeholder outside phone register summaries. */
        <p className="metric-strip-notes metric-strip-notes-empty" aria-hidden>
          &nbsp;
        </p>
      )}
    </div>
  );
});
