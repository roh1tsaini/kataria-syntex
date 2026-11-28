import { Fragment, type HTMLAttributes, type ReactNode } from "react";
import { Skeleton } from "@/ui/components/motion";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";

export function RegisterCardHeader({
  children,
  quantity,
}: {
  children: ReactNode;
  quantity?: ReactNode;
}) {
  return (
    <div className="receipt-summary">
      <div className="receipt-identity">{children}</div>
      {quantity != null && (
        <div className="receipt-summary-weight">{quantity}</div>
      )}
    </div>
  );
}

export function RegisterCardFacts({
  facts,
}: {
  facts: readonly (string | null | undefined)[];
}) {
  const items = facts.filter((fact): fact is string => Boolean(fact));
  if (!items.length) return null;
  const text = items.join(" · ");
  return (
    <p className="receipt-details tabular-nums" title={text}>
      {items.map((fact, index) => (
        <Fragment key={`${index}-${fact}`}>
          {index > 0 && " · "}
          <span
            className={fact.length <= 24 ? "receipt-fact-nowrap" : undefined}
          >
            {fact}
          </span>
        </Fragment>
      ))}
    </p>
  );
}

export function RegisterCardActions({
  children,
  status,
}: {
  children: ReactNode;
  status?: ReactNode;
}) {
  return (
    <div className="receipt-footer">
      {status && <div className="receipt-status">{status}</div>}
      <div className="receipt-actions">{children}</div>
    </div>
  );
}

/** Shared surface for table rows, cards, boards and empty states. */
export function RegisterCard({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "ui-register min-w-0 overflow-clip rounded-(--radius-surface) border border-border bg-card",
        className,
      )}
      {...props}
    />
  );
}

export function CountPill({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex min-h-5 items-center rounded-(--radius-full) bg-muted px-2 py-0.5 text-(length:--text-meta) font-medium tabular-nums text-muted-foreground">
      {children}
    </span>
  );
}

export function RegisterBar({
  title,
  count,
  children,
}: {
  title: ReactNode;
  count?: number;
  children?: ReactNode;
}) {
  return (
    <div className="register-bar">
      <div className="register-heading font-heading text-(length:--text-section) font-semibold tracking-(--tracking-heading) text-foreground">
        {title}
        {count !== undefined && <CountPill>{count}</CountPill>}
      </div>
      {children && (
        <div className="flex min-w-0 flex-wrap items-center gap-(--space-inline)">
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * Mirrors the loaded toolbar: the heading and count on every width, then
 * search beside one Filter button on phone, or search, Filters, sort and
 * List/Board on wide layouts.
 */
export function RegisterToolbarSkeleton({
  showViewControl = false,
  showFilters = true,
}: {
  showViewControl?: boolean;
  showFilters?: boolean;
} = {}) {
  const phone = useFormFactor();
  return (
    <div className="register-tools" aria-hidden>
      <div className="register-heading">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-5 w-7 rounded-full" />
      </div>
      <div className="register-toolbar">
        <Skeleton className="register-search h-(--control-h) rounded-full" />
        {phone ? (
          <Skeleton className="register-filter-button h-(--control-h) w-24 rounded-full" />
        ) : (
          <>
            {showFilters && (
              <Skeleton className="register-filter-button h-(--control-h) w-24 rounded-full" />
            )}
            <Skeleton className="register-sort-picker h-(--control-h) w-36 rounded-full" />
            {showViewControl && (
              <Skeleton className="h-(--control-h) w-28 rounded-full" />
            )}
          </>
        )}
      </div>
    </div>
  );
}
