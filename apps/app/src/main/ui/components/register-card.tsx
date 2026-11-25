import {
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { Ellipsis, type LucideIcon } from "lucide-react";
import { Skeleton } from "@/ui/components/motion";
import { nearestScrollContainer } from "@/ui/components/work-page";
import { Button } from "@/ui/components/ui/button";
import { FieldActionSheet } from "@/ui/components/ui/action-sheet";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/ui/components/ui/popover";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { cn } from "@/ui/lib/cn";

/**
 * Row, receipt-card and board actions share one labelled soft capsule so
 * Send, Check stock, History, Details and Restore read as one set.
 */
export const REGISTER_ACTION = { variant: "secondary", size: "sm" } as const;

/** One thing a record lets the user do, named by its real action. */
export type RegisterAction = {
  /** Short visible name: "Send", "Receive", "Check stock", "History". */
  label: string;
  /** Full accessible name, such as "Send Lot 12". */
  name: string;
  icon?: LucideIcon;
  title?: string;
  onSelect: () => void;
};

/**
 * Wide table rows show every action as a labelled button. Phone cards and
 * board cards show the first action as the one named next step and put the
 * rest in a More menu.
 */
export function RegisterActions({
  record,
  actions,
  layout,
}: {
  record: string;
  actions: readonly RegisterAction[];
  layout: "row" | "card";
}) {
  if (!actions.length) return null;
  const button = (action: RegisterAction) => {
    const Icon = action.icon;
    return (
      <Button
        key={action.label}
        type="button"
        {...REGISTER_ACTION}
        aria-label={action.name}
        title={action.title}
        onClick={action.onSelect}
      >
        {Icon && <Icon aria-hidden />}
        {action.label}
      </Button>
    );
  };
  if (layout === "row") return <>{actions.map(button)}</>;
  const [next, ...rest] = actions;
  return (
    <>
      {button(next)}
      {rest.length > 0 && <RegisterMoreMenu record={record} actions={rest} />}
    </>
  );
}

function RegisterMoreMenu({
  record,
  actions,
}: {
  record: string;
  actions: readonly RegisterAction[];
}) {
  const phone = useFormFactor();
  const [open, setOpen] = useState(false);
  const trigger = (
    <Button
      type="button"
      {...REGISTER_ACTION}
      className="register-more-button"
      aria-label={`More actions for ${record}`}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={phone ? () => setOpen(true) : undefined}
    >
      <Ellipsis aria-hidden />
    </Button>
  );
  const items = (
    <div className="register-menu" role="group" aria-label={record}>
      {actions.map((action) => {
        const Icon = action.icon;
        return (
          <Button
            key={action.label}
            type="button"
            variant="ghost"
            className="register-menu-item"
            aria-label={action.name}
            title={action.title}
            onClick={() => {
              setOpen(false);
              action.onSelect();
            }}
          >
            {Icon && <Icon aria-hidden />}
            <span>{action.label}</span>
          </Button>
        );
      })}
    </div>
  );
  if (phone)
    return (
      <>
        {trigger}
        <FieldActionSheet open={open} onOpenChange={setOpen} title={record}>
          {items}
        </FieldActionSheet>
      </>
    );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverContent
        align="end"
        collisionPadding={12}
        className="register-menu-popover"
      >
        {items}
      </PopoverContent>
    </Popover>
  );
}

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
  const scrollLeft = useRef(0);
  const previousCriteria = useRef(criteriaKey);
  // The page scrolls the rows. New criteria show the first rows: when the
  // page has scrolled past the table top, bring the table back to it.
  useLayoutEffect(() => {
    const element = viewport.current;
    const page = nearestScrollContainer(element);
    if (previousCriteria.current !== criteriaKey && element && page) {
      const offset =
        element.getBoundingClientRect().top -
        page.getBoundingClientRect().top -
        page.clientTop;
      if (offset < 0) page.scrollTop += offset;
    }
    previousCriteria.current = criteriaKey;
  }, [criteriaKey]);

  useLayoutEffect(() => {
    const element = viewport.current;
    const table = element?.querySelector("table");
    if (!element || !table) return;
    // Hidden work pages can lose their native sideways offset before they
    // reopen, so it is remembered while visible and restored on reveal.
    let visible = false;
    const sync = () => {
      if (!element.clientWidth) {
        visible = false;
        return;
      }
      // A table that fits is clipped instead of scrolled, so its header can
      // stick to the page. A wider one scrolls sideways and its header
      // follows the page through the scroll-linked rule in screens.css.
      const overflow =
        table.getBoundingClientRect().width > element.clientWidth + 0.5;
      element.dataset.overflow = overflow ? "scroll" : "fit";
      const head = table.tHead?.offsetHeight ?? 0;
      element.style.setProperty(
        "--register-head-travel",
        `${Math.max(0, table.offsetHeight - head)}px`,
      );
      if (!visible) {
        element.scrollLeft = scrollLeft.current;
        visible = true;
      }
      element.toggleAttribute("data-scrolled", element.scrollLeft > 0.5);
    };
    const remember = () => {
      if (visible && element.clientWidth) {
        scrollLeft.current = element.scrollLeft;
        element.toggleAttribute("data-scrolled", element.scrollLeft > 0.5);
      }
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    observer.observe(table);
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
      <div className="register-heading text-(length:--text-body) font-semibold tracking-(--tracking-heading) text-foreground">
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
 * Mirrors the loaded toolbar. Registers with List/Board use the compact
 * phone top: search beside one Filter and sort button, with no title row.
 */
export function RegisterToolbarSkeleton({
  showViewControl = false,
  showFilters = true,
  compact = showViewControl,
}: {
  showViewControl?: boolean;
  showFilters?: boolean;
  compact?: boolean;
} = {}) {
  const phone = useFormFactor();
  if (phone && compact)
    return (
      <div className="register-tools" aria-hidden>
        <div className="register-toolbar" data-compact="">
          <Skeleton className="register-search h-(--control-h) rounded-full" />
          <Skeleton className="register-filter-button h-(--control-h) w-36 rounded-full" />
        </div>
      </div>
    );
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
