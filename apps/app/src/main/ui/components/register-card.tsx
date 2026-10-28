import type { HTMLAttributes, ReactNode } from "react";
import { fmtKg } from "@kataria-syntex/shared";
import { Skeleton } from "@/ui/components/motion";
import { cn } from "@/ui/lib/cn";

/** Shared register surface; toolbars and totals stay within the same boundary. */
export function RegisterCard({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "ui-register overflow-clip rounded-(--radius-surface) border border-border bg-card",
        className,
      )}
      {...props}
    />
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
        "inline-flex min-h-5 items-center rounded-(--radius-control) bg-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}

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
        "flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-5 py-3",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
        {title}
        {count !== undefined && <CountPill>{count}</CountPill>}
      </div>
      {(note || action || children) && (
        <div className="flex min-w-0 items-center gap-2.5">
          {note && (
            <span className="text-xs text-muted-foreground">{note}</span>
          )}
          {children}
          {action}
        </div>
      )}
    </div>
  );
}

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
        "flex min-h-11 items-center justify-between gap-3 border-t border-border bg-muted px-5 py-2.5 text-xs",
        className,
      )}
    >
      <span className="tabular-nums text-muted-foreground">
        {count} {count === 1 ? labels.singular : labels.plural}
      </span>
      {totalKg !== undefined && (
        <span className="flex items-baseline gap-1.5">
          <span className="text-muted-foreground">Net</span>
          <strong className="text-sm font-semibold tabular-nums text-foreground">
            {fmtKg(totalKg)} kg
          </strong>
        </span>
      )}
    </div>
  );
}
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
        "flex min-h-11 items-center justify-between border-t border-border bg-muted px-5 py-3",
        className,
      )}
    >
      <Skeleton className="h-4 w-24 rounded-md" />
      {!countOnly && <Skeleton className="h-4 w-28 rounded-md" />}
    </div>
  );
}
