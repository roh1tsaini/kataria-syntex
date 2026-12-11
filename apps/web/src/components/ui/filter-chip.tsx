import type { ComponentProps } from "react";
import { cn } from "@kataria-syntex/shared/cn";

/**
 * Pill toggle for quick filters (product types, shade card pages). The
 * pressed chip fills with ink; the rest stay quiet on the surface.
 * `tone="dark"` is the same chip for dark fields such as the shade card.
 */
export function FilterChip({
  pressed,
  count,
  tone = "light",
  className,
  children,
  ...props
}: Omit<ComponentProps<"button">, "type" | "aria-pressed"> & {
  pressed: boolean;
  count?: number;
  tone?: "light" | "dark";
}) {
  const dark = tone === "dark";
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className={cn(
        "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-[length:var(--text-body)] font-medium whitespace-nowrap transition-colors duration-200 select-none",
        dark
          ? pressed
            ? "border-on-dark bg-on-dark text-dark"
            : "border-dark-line text-on-dark-soft hover:border-on-dark-soft hover:text-on-dark"
          : pressed
            ? "border-ink bg-ink text-surface"
            : "border-line bg-surface text-ink-soft hover:border-ink/30 hover:text-ink",
        className,
      )}
      {...props}
    >
      {children}
      {count === undefined ? null : (
        <span
          className={cn(
            "tnum text-sm",
            dark
              ? pressed
                ? "text-dark/70"
                : "text-on-dark-soft"
              : pressed
                ? "text-surface/75"
                : "text-ink-soft",
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}
