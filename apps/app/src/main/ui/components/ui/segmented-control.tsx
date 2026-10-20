import { useId } from "react";
import { motion, useReducedMotion } from "motion/react";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/ui/lib/cn";
import { SPRING } from "@/ui/lib/motion";

export type SegmentedOption<T extends string> = {
  value: T;
  label: string;
  icon?: LucideIcon;
  ariaLabel?: string;
  title?: string;
};

/**
 * The one segmented control (design.md Section 3 "Unit switch"):
 * nav density, theme, weight unit and auth method all render through this.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
  variant = "icon",
  className,
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  /** Accessible name for the group. */
  label: string;
  variant?: "icon" | "text" | "tab";
  className?: string;
}) {
  const reduce = useReducedMotion();
  const layoutId = useId();

  const item =
    variant === "icon"
      ? "size-7 touch-44"
      : variant === "text"
        ? "h-7 touch-44 min-w-12 px-3 text-xs font-semibold"
        : "h-7 touch-44 gap-1.5 px-2 text-meta font-medium";

  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 rounded-4xl bg-muted/60 p-0.5",
        className,
      )}
    >
      {options.map((option) => {
        const active = option.value === value;
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={active}
            aria-label={option.ariaLabel ?? option.label}
            title={option.title}
            className={cn(
              "btn-motion relative inline-flex items-center justify-center rounded-2xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
              item,
              active
                ? "text-foreground"
                : "text-muted-foreground [@media(hover:hover)]:hover:text-foreground active:text-foreground",
            )}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={reduce ? { duration: 0 } : SPRING}
                className="absolute inset-0 rounded-2xl bg-card"
                aria-hidden
              />
            )}
            {Icon && (
              <Icon className="relative z-10 size-4 shrink-0" aria-hidden />
            )}
            {variant !== "icon" && (
              <span className="relative z-10 truncate">{option.label}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
