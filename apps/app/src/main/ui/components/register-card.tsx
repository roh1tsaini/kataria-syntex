import type { HTMLAttributes, ReactNode } from "react";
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
        "inline-flex min-h-5 items-center rounded-(--radius-control) bg-muted px-2 py-0.5 text-[length:calc(11px*var(--text-scale))] font-medium tabular-nums text-muted-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function RegisterTable({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div
      className="register-table-scroll"
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      {children}
    </div>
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

export function RegisterToolbarSkeleton() {
  return (
    <div className="register-tools" aria-hidden>
      <div className="register-heading">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="size-5 rounded-full" />
      </div>
      <div className="register-toolbar">
        <Skeleton className="register-search h-(--control-h)" />
        <Skeleton className="h-(--control-h) w-24" />
        <Skeleton className="h-(--control-h) w-36" />
      </div>
    </div>
  );
}

export function RegisterFooterSkeleton() {
  return (
    <div className="register-pagination" aria-hidden>
      <Skeleton className="h-4 w-24 rounded-md" />
      <div className="register-page-controls">
        <Skeleton className="h-(--control-h-sm) w-28" />
        <Skeleton className="h-(--control-h-sm) w-28" />
      </div>
    </div>
  );
}
