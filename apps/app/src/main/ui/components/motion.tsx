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
  pill: "rounded-full",
  surface: "rounded-(--radius-surface)",
  circle: "rounded-full",
} as const;

export type SkeletonShape = keyof typeof SKELETON_SHAPES;

export function Skeleton({
  className,
  shape = "text",
}: {
  className?: string;
  shape?: SkeletonShape;
}) {
  return (
    <div
      className={cn(
        "ui-skeleton animate-pulse",
        SKELETON_SHAPES[shape],
        className,
      )}
      aria-hidden
    />
  );
}
