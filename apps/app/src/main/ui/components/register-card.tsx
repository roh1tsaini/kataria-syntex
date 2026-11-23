import {
  useLayoutEffect,
  useRef,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { Skeleton } from "@/ui/components/motion";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";

/**
 * Row, receipt-card and board actions share one labelled soft capsule so
 * Move, Stock, History, Details and Restore read as one set.
 */
export const REGISTER_ACTION = { variant: "secondary", size: "sm" } as const;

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
  const text = facts.filter(Boolean).join(" · ");
  return text ? (
    <p className="receipt-details tabular-nums" title={text}>
      {text}
    </p>
  ) : null;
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

export function RegisterTable({
  label,
  criteriaKey,
  children,
  footer,
}: {
  label: string;
  criteriaKey?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const position = useRef({ top: 0, left: 0 });
  const previousCriteria = useRef(criteriaKey);
  useLayoutEffect(() => {
    if (previousCriteria.current !== criteriaKey && viewport.current) {
      position.current.top = 0;
      viewport.current.scrollTop = 0;
    }
    previousCriteria.current = criteriaKey;
  }, [criteriaKey]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    // Hidden work pages can lose their native scroll offset before they reopen.
    let visible = false;
    const restore = () => {
      if (!element.clientHeight) {
        visible = false;
        return;
      }
      if (!visible) {
        element.scrollTo(position.current);
        visible = true;
      }
    };
    const remember = () => {
      if (visible && element.clientHeight) {
        position.current = { top: element.scrollTop, left: element.scrollLeft };
      }
    };
    restore();
    const observer = new ResizeObserver(restore);
    observer.observe(element);
    element.addEventListener("scroll", remember, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", remember);
    };
  }, []);

  return (
    <div
      ref={viewport}
      className="register-table-scroll"
      role="region"
      aria-label={label}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users must be able to scroll the table.
      tabIndex={0}
    >
      {children}
      {footer}
    </div>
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
      <div className="register-heading text-sm font-semibold tracking-tight text-foreground">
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

export function RegisterToolbarSkeleton({
  showViewControl = false,
  showFilters = true,
}: {
  showViewControl?: boolean;
  showFilters?: boolean;
} = {}) {
  const phone = useFormFactor();
  const view = showViewControl && (
    <Skeleton className="h-(--control-h) w-28 rounded-full" />
  );
  return (
    <div className="register-tools" aria-hidden>
      <div className="register-heading-row">
        <div className="register-heading">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-5 w-7 rounded-full" />
        </div>
        {phone && view}
      </div>
      <div className="register-toolbar">
        <Skeleton className="register-search h-(--control-h) rounded-full" />
        {showFilters && (
          <Skeleton className="register-filter-button h-(--control-h) w-24 rounded-full" />
        )}
        <Skeleton className="register-sort-picker h-(--control-h) w-36 rounded-full" />
        {!phone && view}
      </div>
    </div>
  );
}
