import { Progress as ProgressPrimitive } from "@base-ui/react/progress";
import { cn } from "@/ui/lib/cn";
import "./primitives.css";

function Progress({
  className,
  children,
  value,
  min = 0,
  max = 100,
  ...props
}: ProgressPrimitive.Root.Props) {
  const span = max - min;
  const scale =
    value != null && Number.isFinite(value)
      ? Math.max(
          0,
          Math.min(1, span > 0 ? (value - min) / span : value >= max ? 1 : 0),
        )
      : null;

  return (
    <ProgressPrimitive.Root
      value={value}
      min={min}
      max={max}
      data-slot="progress"
      className={cn("flex flex-wrap gap-3", className)}
      {...props}
    >
      {children}
      <ProgressTrack>
        <ProgressIndicator scale={scale} />
      </ProgressTrack>
    </ProgressPrimitive.Root>
  );
}

function ProgressTrack({ className, ...props }: ProgressPrimitive.Track.Props) {
  return (
    <ProgressPrimitive.Track
      className={cn(
        "relative flex h-2 w-full items-center overflow-x-hidden rounded-(--radius-full) bg-muted",
        className,
      )}
      data-slot="progress-track"
      {...props}
    />
  );
}

function ProgressIndicator({
  className,
  scale,
  style,
  ...props
}: ProgressPrimitive.Indicator.Props & { scale: number | null }) {
  return (
    <ProgressPrimitive.Indicator
      data-slot="progress-indicator"
      className={cn("h-full rounded-(--radius-full) bg-primary", className)}
      style={
        scale === null
          ? style
          : { width: "100%", transform: `scaleX(${scale})`, ...style }
      }
      {...props}
    />
  );
}

export { Progress };
