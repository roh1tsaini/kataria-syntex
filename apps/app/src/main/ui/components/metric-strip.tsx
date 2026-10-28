import type { LucideIcon } from "lucide-react";
import { Skeleton } from "@/ui/components/motion";
import { cn } from "@/ui/lib/cn";

type Metric = {
  label: string;
  value: string | undefined;
  unit?: string;
  detail?: string;
  icon?: LucideIcon;
};

export function MetricStrip({
  metrics,
  label = "Register summary",
  className,
}: {
  metrics: Metric[];
  label?: string;
  className?: string;
}) {
  return (
    <dl aria-label={label} className={cn("metric-strip", className)}>
      {metrics.map(({ label: title, value, unit, detail, icon: Icon }) => (
        <div className="metric" key={title}>
          <dt className="metric-label">
            {title}
            {Icon && <Icon className="size-4" aria-hidden />}
          </dt>
          <dd className="metric-value">
            {value === undefined ? (
              <Skeleton className="h-8 w-28 max-w-full" />
            ) : (
              <>
                <span>{value}</span>
                {unit && <span className="metric-unit">{unit}</span>}
              </>
            )}
          </dd>
          {detail && <p className="metric-detail">{detail}</p>}
        </div>
      ))}
    </dl>
  );
}
