import { useId, type ComponentProps } from "react";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { cn } from "@/ui/lib/cn";

/** One moving highlight per group, shared by radio, button and link choices. */
export function SlidingChoiceGroup({
  children,
  className,
  ...props
}: ComponentProps<"div">) {
  const id = useId();
  return (
    <LayoutGroup id={id}>
      <div
        data-slot="sliding-choice-group"
        className={cn("relative", className)}
        {...props}
      >
        {children}
      </div>
    </LayoutGroup>
  );
}

export function SlidingChoiceIndicator({
  active,
  className,
}: {
  active: boolean;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  if (!active) return null;

  return (
    <motion.span
      data-slot="sliding-choice-indicator"
      aria-hidden="true"
      layoutId="selected-choice"
      initial={false}
      transition={
        reduceMotion
          ? { duration: 0 }
          : { type: "spring", stiffness: 520, damping: 36, mass: 0.85 }
      }
      className={cn(
        "pointer-events-none absolute inset-0 -z-10 rounded-[inherit] border border-border bg-card shadow-(--shadow-control)",
        className,
      )}
    />
  );
}
