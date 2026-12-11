/**
 * Download/install progress bar: the maia Progress with a percent/size
 * readout.
 *
 * The readout is percent and total size only. Transferred bytes and ETA were
 * dropped: both change every tick and the browser's own download manager
 * already shows them, while a percent that climbed past 100 on Electron is
 * what surfaced this component.
 *
 * The fill is the official indicator's width plus a CSS transition, never a
 * JS animation loop: the update store throttles the samples it pushes and the
 * transition smooths the gap between them, and unlike a rAF loop it keeps
 * advancing when a window is minimized or a WebView goes to the background.
 */
import { formatUpdateProgress } from "@kataria-syntex/shared/format";
import { Progress } from "@/ui/components/ui/progress";
import { cn } from "@/ui/lib/cn";
import "./progress-bar.css";

export function ProgressBar({
  percent,
  totalBytes,
  className,
}: {
  percent: number;
  totalBytes: number;
  className?: string;
}) {
  const known = totalBytes > 0;
  const clamped = Math.max(0, Math.min(100, percent));

  return (
    <Progress
      value={known ? clamped : null}
      className={cn(
        "w-full flex-col gap-1.5",
        // Unknown size, so an honest shimmer instead of a bar pinned at 0%.
        "[&_[data-slot=progress-indicator][data-indeterminate]]:w-2/5",
        "[&_[data-slot=progress-indicator][data-indeterminate]]:motion-safe:animate-[shimmer_var(--duration-loading)_var(--ease-linear)_infinite]",
        className,
      )}
    >
      <span className="text-right text-(length:--text-meta) tabular-nums text-muted-foreground">
        {known
          ? formatUpdateProgress({ percent: clamped, totalBytes })
          : "Downloading…"}
      </span>
    </Progress>
  );
}
