import { useState, type CSSProperties } from "react";
import { cn } from "@/ui/lib/cn";
import { useSkeletonPresence } from "@/ui/lib/skeleton-presence";
// The skeleton surface and its sheen ride with the component, so a Skeleton
// never paints before its own CSS has loaded.
import "@/ui/components/ui/primitives.css";

/**
 * Rounding presets matched to what the placeholder stands in for. Text lines
 * and badges take the small crisp radius; controls, pills and circles follow
 * their real counterparts. `className` still wins through `cn`.
 */
const SKELETON_SHAPES = {
  text: "rounded-(--shape-sm)",
  control: "rounded-(--radius-control)",
  pill: "rounded-(--radius-capsule)",
  surface: "rounded-(--radius-surface)",
  circle: "rounded-full",
} as const;

type SkeletonShape = keyof typeof SKELETON_SHAPES;

/** One pulse-and-sheen cycle, kept in step with `--duration-skeleton`. */
const SKELETON_CYCLE_MS = 2000;

type SkeletonStyle = CSSProperties & {
  "--skeleton-phase"?: string;
  "--skeleton-wait"?: string;
  "--skeleton-rise"?: string;
};

/**
 * The negative delay, read once per mount, starts the pulse and the sheen at
 * the wall clock's phase instead of at t = 0. Every skeleton on screen then
 * sweeps the same cycle, so a remount across boot -> route -> in-page handoffs
 * joins mid-sweep and never jumps in brightness against the skeletons that are
 * already running.
 *
 * The frame around the bars is on screen at once, but the bars themselves wait
 * `--delay-loading-skeleton`, so an answer that comes right away never flashes
 * grey. Bars that take over from other bars do not wait.
 */
function useSkeletonStyle(): SkeletonStyle {
  const [phase] = useState(() =>
    typeof performance === "undefined"
      ? 0
      : -(performance.now() % SKELETON_CYCLE_MS),
  );
  const { continues } = useSkeletonPresence();
  return {
    "--skeleton-phase": `${phase}ms`,
    ...(continues
      ? { "--skeleton-wait": "0ms", "--skeleton-rise": "0ms" }
      : {}),
  };
}

export function Skeleton({
  className,
  shape = "text",
}: {
  className?: string;
  shape?: SkeletonShape;
}) {
  const style = useSkeletonStyle();
  return (
    <div
      className={cn(
        "ui-skeleton animate-pulse",
        SKELETON_SHAPES[shape],
        className,
      )}
      style={style}
      aria-hidden
    />
  );
}

/**
 * One word or figure still loading, drawn inside the element that will hold it.
 * The bar is shorter than any line box, so the real element's own font and line
 * height keep deciding the height and nothing moves when the text lands. Only
 * the width class is the caller's choice.
 */
export function TextBar({ className }: { className?: string }) {
  const style = useSkeletonStyle();
  return (
    <span
      className={cn(
        "ui-skeleton animate-pulse inline-block h-[0.7em] align-middle",
        SKELETON_SHAPES.text,
        className,
      )}
      style={style}
      aria-hidden
    />
  );
}
