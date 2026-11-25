import { Skeleton } from "@/ui/components/motion";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";

type Metric = {
  label: string;
  value: string | undefined;
  /** Compact headline value shown on phone (for example rounded whole kg). */
  phoneValue?: string;
  unit?: string;
  detail?: string;
  /** Hide routine explanatory detail on phone so the 3-number row stays compact. */
  hideDetailOnPhone?: boolean;
};

export function MetricStrip({
  metrics,
  label = "Register summary",
  filtered = false,
  className,
}: {
  metrics: Metric[];
  label?: string;
  filtered?: boolean;
  className?: string;
}) {
  const phone = useFormFactor();
  const phoneNotes = phone
    ? metrics.flatMap((metric) =>
        metric.detail && !metric.hideDetailOnPhone ? [metric.detail] : [],
      )
    : [];
  const accessibleLabel = filtered ? `Matching ${label.toLowerCase()}` : label;
  return (
    <div
      className={cn("metric-strip", className)}
      data-filtered={filtered ? "" : undefined}
    >
      {filtered && <p className="metric-strip-caption">Matching</p>}
      <dl aria-label={accessibleLabel} className="metric-strip-grid">
        {metrics.map(({ label: title, value, phoneValue, unit, detail }) => {
          const shown =
            value === undefined
              ? undefined
              : phone && phoneValue !== undefined
                ? phoneValue
                : value;
          return (
            <div className="metric" key={title}>
              <dt className="metric-label">{title}</dt>
              <dd className="metric-value">
                {shown === undefined ? (
                  // One line tall, matching the loaded value's line box.
                  <Skeleton className="h-lh w-20 max-w-full md:w-28" />
                ) : (
                  <>
                    <span>{shown}</span>
                    {unit && <span className="metric-unit">{unit}</span>}
                  </>
                )}
              </dd>
              {!phone && detail && <p className="metric-detail">{detail}</p>}
            </div>
          );
        })}
      </dl>
      {phoneNotes.length > 0 && (
        <p className="metric-strip-note">{phoneNotes.join(" ")}</p>
      )}
    </div>
  );
}
