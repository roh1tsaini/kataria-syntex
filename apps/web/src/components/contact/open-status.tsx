"use client";

import { cn } from "@kataria-syntex/shared/cn";
import { useOpenStatus } from "@/lib/use-open-status";

/**
 * Live open or closed status for the desk. Colour is paired with the text
 * label, never used alone.
 */
export function OpenStatusBadge({
  checkingLabel,
  className,
}: {
  checkingLabel: string;
  className?: string;
}) {
  const status = useOpenStatus();
  return (
    <p
      role="status"
      data-open={status ? status.open : undefined}
      className={cn(
        "inline-flex min-h-9 items-center gap-2 rounded-full border border-line bg-surface px-3.5 text-sm font-semibold text-ink",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-2.5 shrink-0 rounded-full",
          status === null
            ? "bg-ink-soft/40"
            : status.open
              ? "bg-success"
              : "bg-danger",
        )}
      />
      {status ? status.label : checkingLabel}
    </p>
  );
}
