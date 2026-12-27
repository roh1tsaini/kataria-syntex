import { useState, type CSSProperties } from "react";
import { cn } from "@/ui/lib/cn";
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

export type SkeletonShape = keyof typeof SKELETON_SHAPES;

/** One pulse-and-sheen cycle, kept in step with `--duration-skeleton`. */
const SKELETON_CYCLE_MS = 2000;

type SkeletonStyle = CSSProperties & { "--skeleton-phase"?: string };

export function Skeleton({
  className,
  shape = "text",
}: {
  className?: string;
  shape?: SkeletonShape;
}) {
  // The negative delay, read once per mount, starts the pulse and the sheen
  // at the wall clock's phase instead of at t = 0. Every skeleton on screen
  // then sweeps the same cycle, so a remount across boot -> route -> in-page
  // handoffs joins mid-sweep and never jumps in brightness against the
  // skeletons that are already running.
  const [phase] = useState(() =>
    typeof performance === "undefined"
      ? 0
      : -(performance.now() % SKELETON_CYCLE_MS),
  );
  const style: SkeletonStyle = { "--skeleton-phase": `${phase}ms` };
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
