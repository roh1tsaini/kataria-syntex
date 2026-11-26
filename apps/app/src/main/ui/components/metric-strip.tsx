import { Skeleton } from "@/ui/components/motion";
import { cn } from "@/ui/lib/cn";

type Metric = {
  label: string;
  value: string | undefined;
  unit?: string;
  /** Quiet note about the figure, for example "1 cancelled". */
  detail?: string;
};

/**
 * One summary layout on every width: label, value above its unit and the
 * tile's note beneath it. Only padding and value size tighten on phone, so
 * both layouts show the same figures at the same precision.
 */
export function MetricStrip({
  metrics,
  label = "Register summary",
  caption,
  filtered = false,
  className,
}: {
  metrics: Metric[];
  label?: string;
  /** Visible caption naming what the figures cover; omitted when obvious. */
  caption?: string;
  filtered?: boolean;
  className?: string;
}) {
  const accessibleLabel = filtered ? `Matching ${label.toLowerCase()}` : label;
  const captionText = filtered ? "Matching" : caption;
  return (
    <div
      className={cn("metric-strip", className)}
      data-filtered={filtered ? "" : undefined}
    >
      {captionText && <p className="metric-strip-caption">{captionText}</p>}
      <dl aria-label={accessibleLabel} className="metric-strip-grid">
        {metrics.map(({ label: title, value, unit, detail }) => (
          <div className="metric" key={title}>
            <dt className="metric-label">{title}</dt>
            <dd className="metric-value">
              {value === undefined ? (
                // One line tall, matching the loaded value's line box.
                <Skeleton className="h-lh w-20 max-w-full md:w-28" />
              ) : (
                <>
                  <span>{value}</span>
                  {unit && <span className="metric-unit">{unit}</span>}
                </>
              )}
            </dd>
            {detail && <dd className="metric-detail">{detail}</dd>}
          </div>
        ))}
      </dl>
    </div>
  );
}
