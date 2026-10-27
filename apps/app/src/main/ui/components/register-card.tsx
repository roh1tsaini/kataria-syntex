import type { HTMLAttributes, ReactNode } from "react";
import { fmtKg } from "@kataria-syntex/shared";
import { Skeleton } from "@/ui/components/motion";
import { cn } from "@/ui/lib/cn";

export function RegisterCard({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "overflow-clip rounded-xl border border-border bg-card shadow-xs ring-1 ring-foreground/10",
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
        "inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground",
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
        "flex min-h-11 flex-wrap items-center justify-between gap-3 border-b border-border bg-card/60 px-3 py-2.5 backdrop-blur-xs md:px-4",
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
        "sticky bottom-[calc(var(--tab-bar-h)+var(--safe-area-inset-bottom)+2*var(--space-inline))] flex min-h-11 items-center justify-between gap-3 border-t border-border bg-card/90 px-4 py-2.5 text-xs backdrop-blur-xs md:bottom-0",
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
        "flex min-h-11 items-center justify-between border-t border-border p-3.5",
        className,
      )}
    >
      <Skeleton className="h-4 w-24 rounded-md" />
      {!countOnly && <Skeleton className="h-4 w-28 rounded-md" />}
    </div>
  );
}
