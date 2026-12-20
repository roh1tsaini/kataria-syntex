import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Skeleton } from "@/ui/components/motion";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";

type Metric = {
  label: string;
  /** Label used when `value` is `"1"`, for example `"Order"` for `"Orders"`. */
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
 * phone layouts render a value-first two-column hairline grid (with the first
 * metric spanning full width when three metrics are shown), with factual notes
 * (such as "1 cancelled") gathered on one quiet strip beneath it.
 *
 * A wide note sits opposite its figure on the figure's own line. When one does
 * not fit there the whole strip gathers its notes on that same strip under the
 * figures, so a note is never cut short by the tile it sits in.
 */
export const MetricStrip = memo(function MetricStrip({
  metrics,
  label = "Register summary",
  caption,
  filtered = false,
  pending = false,
  reserveNotes = false,
  className,
}: {
  metrics: Metric[];
  label?: string;
  /** Visible caption naming what the figures cover; omitted when obvious. */
  caption?: string;
  filtered?: boolean;
  /** A refetch is running, so the figures still describe the last criteria. */
  pending?: boolean;
  /** Keep the notes slot reserved while figures load when notes can arrive with data. */
  reserveNotes?: boolean;
  className?: string;
}) {
  const accessibleLabel = filtered ? `Matching ${label.toLowerCase()}` : label;
  const captionText = filtered ? "Matching" : caption;
  const phone = useFormFactor();
  // Shown on phone only, where the per-tile notes are hidden, so each note is
  // read once at every width.
  const phoneNotes = metrics.flatMap(({ detail, explain }) =>
    detail && !explain ? [detail] : [],
  );
  // Wide keeps explanation-only notes too, so an explanation of how a figure
  // is worked out still reads beside the figures it explains.
  const wideNotes = metrics.flatMap(({ detail }) => (detail ? [detail] : []));
  const grid = useRef<HTMLDListElement>(null);
  // A note too long for the figure's line moves every note onto one line under
  // the figures, so no note is ever cut with an ellipsis. A strip that reserves
  // the notes line for data that has not arrived yet keeps that line at every
  // width, so the summary holds one height from the skeleton to the rows.
  const [notesFit, setNotesFit] = useState(false);
  const notesRow = !phone && (reserveNotes || notesFit);
  // Bumped on every width change so the fit is measured again even when the
  // last answer was already "no row", which React would otherwise skip.
  const [remeasure, setRemeasure] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const width = useRef<number | null>(null);
  const noteText = metrics.map((metric) => metric.detail ?? "").join("\u0000");

  // The fit is a measurement, not a style: one line per note that wears one,
  // read after every render that could change either side of it. While the
  // row holds the notes the tiles carry none, so there is nothing left to
  // measure and the row stays until the strip changes width.
  useLayoutEffect(() => {
    if (phone || notesRow) return;
    const list = grid.current;
    if (!list) return;
    for (const note of list.querySelectorAll<HTMLElement>(".metric-detail")) {
      if (note.scrollWidth > note.clientWidth + 1) {
        setNotesFit(true);
        return;
      }
    }
  }, [phone, notesRow, noteText, remeasure]);

  // A strip that changes width re-answers the question, so a note that fits
  // beside its figure comes back and one that no longer fits moves down. The
  // observer watches the strip's inline size alone, so the height the notes
  // row adds never feeds back into a new answer.
  useEffect(() => {
    const element = root.current;
    if (!element || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width ?? 0;
      const previous = width.current;
      width.current = next;
      if (previous === null || Math.abs(next - previous) < 1) return;
      setNotesFit(false);
      setRemeasure((count) => count + 1);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The stale dim explains figures that are already on screen; a strip still
  // filling with skeleton bars has nothing to dim, and dimming it would read
  // as a darker placeholder than every other skeleton on the page.
  const stale = pending && metrics.some((metric) => metric.value !== undefined);
  const rowNotes = phone ? phoneNotes : wideNotes;
  const showRow = rowNotes.length > 0 && (phone || notesRow);
  return (
    <div
      ref={root}
      className={cn("metric-strip", className)}
      data-filtered={filtered ? "" : undefined}
      data-count={metrics.length}
      data-notes={notesRow ? "row" : undefined}
      data-stale={stale ? "" : undefined}
      aria-busy={pending || undefined}
    >
      {captionText && <p className="metric-strip-caption">{captionText}</p>}
      <dl ref={grid} aria-label={accessibleLabel} className="metric-strip-grid">
        {metrics.map(({ label: title, singular, value, unit, detail }) => (
          // The tile states whether it carries a note, so the wide strip
          // reserves one line without a `:has()` walk per tile.
          <div
            className="metric"
            key={title}
            data-note={detail ? "" : undefined}
          >
            <dt className="metric-label">
              {value === "1" && singular ? singular : title}
            </dt>
            <dd className="metric-value">
              {value === undefined ? (
                unit ? (
                  // A unit needs its own room on the figure's line. The bar
                  // shrinks into the space left instead of pushing that unit
                  // onto a second line in a narrow four-column strip.
                  <Skeleton className="h-lh w-14 min-w-0 max-w-full shrink sm:w-16" />
                ) : (
                  // One line tall, matching the loaded value's line box. Phone
                  // states the same line in screens.css, so the strip holds its
                  // height as the figures land.
                  <Skeleton className="h-lh w-20 max-w-full md:w-28" />
                )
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
                    value === undefined &&
                      "shrink-0 self-center whitespace-nowrap",
                  )}
                >
                  {unit}
                </span>
              )}
            </dd>
            {detail && (
              /* Wide places the note opposite the figure. The note is never
                 cut short: the fit measurement above moves every note onto
                 the strip's own row before paint, so no hover title is
                 needed to recover hidden text. */
              <dd className="metric-detail">{detail}</dd>
            )}
          </div>
        ))}
      </dl>
      {showRow ? (
        <p className="metric-strip-notes">{rowNotes.join(" · ")}</p>
      ) : reserveNotes ? (
        /* The notes line holds its place when notes can arrive with the data,
           so the toolbar keeps one fixed position while loading. */
        <p className="metric-strip-notes metric-strip-notes-empty" aria-hidden>
          &nbsp;
        </p>
      ) : null}
    </div>
  );
});
