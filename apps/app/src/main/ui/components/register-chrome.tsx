import {
  Fragment,
  useLayoutEffect,
  useRef,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { Skeleton } from "@/ui/components/motion";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { hasOnScreenSkeleton } from "@/ui/hooks/use-loading-delay";
import { cn } from "@/ui/lib/cn";
import { getMotionTiming } from "@/ui/lib/motion";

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

/**
 * Shared surface for table rows, cards, boards and empty states. When a
 * register skeleton that was actually on screen gives way to real content, the
 * content fades in once so the swap does not snap. A fast load, where the
 * skeleton never appeared, and later data refreshes keep still. Rows and the
 * empty state that replace each other, such as deleting the last record or
 * clearing a filter, fade the same way.
 */
export function RegisterCard({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const showedSkeleton = useRef(false);
  const firstRender = useRef(true);
  // Which of the two contents the card holds, so replacing one with the other
  // reads as a change rather than a first paint.
  const contentMode = useRef<"rows" | "empty" | null>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    // Every register skeleton renders `.register-loading`, and the delays keep
    // it out of the DOM until it is actually on screen.
    if (root.querySelector(".register-loading")) {
      showedSkeleton.current = true;
      firstRender.current = false;
      return;
    }
    // Some registers swap their whole section, so the skeleton they replaced
    // is known only by the shared presence handoff.
    const handoff = firstRender.current && hasOnScreenSkeleton();
    firstRender.current = false;
    // Nothing painted yet, such as the delay before the skeleton appears.
    if (!root.children.length) {
      contentMode.current = null;
      return;
    }
    const mode: "rows" | "empty" = Array.from(root.children).some((child) =>
      child.matches('[data-slot="empty"]'),
    )
      ? "empty"
      : "rows";
    const swapped =
      contentMode.current !== null && contentMode.current !== mode;
    contentMode.current = mode;
    if (!showedSkeleton.current && !handoff && !swapped) return;
    showedSkeleton.current = false;
    if (typeof root.animate !== "function") return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (reduced?.matches) return;
    const { duration, easing } = getMotionTiming("enter");
    if (duration === 0) return;
    // Opacity only: a transform would make the card a containing block and
    // break the sticky header's scroll-driven timeline. Real content settles
    // in from near-visible instead of flashing through a blank surface.
    for (const child of root.children) {
      child.animate([{ opacity: 0.72 }, { opacity: 1 }], { duration, easing });
    }
  });
  return (
    <div
      ref={ref}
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
    <span className="inline-flex min-h-(--space-5) items-center rounded-(--radius-full) bg-muted px-(--space-2) py-(--space-0-5) text-(length:--text-meta) font-medium tabular-nums text-muted-foreground">
      {children}
    </span>
  );
}

/**
 * The count pill's loading placeholder, shared by every skeleton that holds
 * a pill's slot: it wears the loaded `CountPill`'s exact height — its
 * min-height floor, meta line box and padding — so nothing shifts when the
 * real count lands.
 */
export function CountPillSkeleton() {
  return (
    <Skeleton
      shape="pill"
      className="inline-block h-[max(var(--space-5),calc(var(--text-meta)*var(--leading-body)+var(--space-1)))] w-8 align-middle"
    />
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
 * List/Board on wide layouts. A register that loads with a scope line keeps
 * that line in place while the rows arrive. The heading wears the real
 * heading's typography and the controls keep the loaded pills' widths, so
 * nothing shifts when the live toolbar replaces this one.
 */
export function RegisterToolbarSkeleton({
  showViewControl = false,
  showFilters = true,
  description,
  title,
}: {
  showViewControl?: boolean;
  showFilters?: boolean;
  description?: string;
  /**
   * Heading text the route already knows, rendered as the real h2 so the
   * width and height match exactly; unknown headings keep a placeholder bar.
   */
  title?: string;
} = {}) {
  const phone = useFormFactor();
  return (
    <div className="register-tools" aria-hidden>
      <div className="register-heading font-heading text-(length:--text-section) font-semibold tracking-(--tracking-heading) text-foreground">
        {title ? (
          <h2>{title}</h2>
        ) : (
          <Skeleton className="h-[1lh] w-32 leading-(--leading-heading)" />
        )}
        <CountPillSkeleton />
        {description && (
          <p className="register-heading-description">{description}</p>
        )}
      </div>
      <div className="register-toolbar">
        <Skeleton shape="pill" className="register-search h-(--control-h)" />
        {phone ? (
          <Skeleton
            shape="pill"
            className="register-filter-button h-(--control-h) w-24"
          />
        ) : (
          <>
            {showFilters && (
              <Skeleton
                shape="pill"
                className="register-filter-button h-(--control-h) w-24"
              />
            )}
            <Skeleton
              shape="pill"
              className="register-sort-picker h-(--control-h) w-36"
            />
            {showViewControl && (
              <Skeleton shape="pill" className="h-(--control-h) w-28" />
            )}
          </>
        )}
      </div>
    </div>
  );
}
