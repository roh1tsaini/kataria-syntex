import type { HTMLAttributes, ReactNode } from "react";

import { fmtKg } from "@kataria-syntex/shared";

import { Skeleton } from "@/ui/components/motion";
import { Card } from "@/ui/components/ui/card";
import { cn } from "@/ui/lib/cn";

/**
 * The one register chrome (design.md Section 3 "Register card"): a 56px bar,
 * the list area, and an optional footer. Every entry list renders through
 * these primitives so the bar, count, note and footer never drift per page.
 */
export function RegisterCard({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <Card className={cn("gap-0 overflow-hidden py-0", className)} {...props} />
  );
}

export function CountPill({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-count font-semibold tabular-nums text-accent-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}

/**
 * The 56px register bar. `title` and `note` accept nodes so a loading state
 * keeps this exact row and just swaps in skeletons; `action` and `children`
 * are the optional right-side slot (Devices places its action there).
 */
export function RegisterBar({
  title,
  count,
  note,
  action,
  children,
  className,
}: {
  title: ReactNode;
  count?: number;
  note?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2 sm:px-5",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2 text-meta font-semibold">
        {title}
        {count !== undefined && <CountPill>{count}</CountPill>}
      </div>
      {(note || action || children) && (
        <div className="flex items-center gap-3">
          {note && (
            <div className="text-sort-meta text-muted-foreground">{note}</div>
          )}
          {children}
          {action}
        </div>
      )}
    </div>
  );
}

/** Default footer noun for entry registers; the Recycle bin passes records. */
const ENTRY_LABELS = { singular: "entry", plural: "entries" };

export function RegisterFooter({
  count,
  totalKg,
  labels = ENTRY_LABELS,
  className,
}: {
  count: number;
  totalKg?: number;
  labels?: { singular: string; plural: string };
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 sm:px-5",
        className,
      )}
    >
      <span className="text-meta font-semibold tabular-nums text-muted-foreground">
        {count} {count === 1 ? labels.singular : labels.plural}
      </span>
      {totalKg !== undefined && (
        <span className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Total net</span>
          <span className="text-meta font-semibold tabular-nums">
            {fmtKg(totalKg)} kg
          </span>
        </span>
      )}
    </div>
  );
}

/** Footer-shaped loading state — same row height as RegisterFooter, so the
 *  card does not resize when the totals land. `countOnly` mirrors a footer
 *  that renders no total (Recycle bin), so no phantom figure appears. */
export function RegisterFooterSkeleton({
  className,
  countOnly = false,
}: {
  className?: string;
  countOnly?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 sm:px-5",
        className,
      )}
    >
      <Skeleton className="h-5 w-24" />
      {!countOnly && (
        <div className="flex items-center gap-1.5">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-5 w-20" />
        </div>
      )}
    </div>
  );
}
