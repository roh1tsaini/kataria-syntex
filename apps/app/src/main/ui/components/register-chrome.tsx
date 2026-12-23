import {
  useContext,
  useLayoutEffect,
  useRef,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ArrowDownUp, ChevronDown, ListFilter, Search } from "lucide-react";
import { Skeleton } from "@/ui/components/motion";
import {
  PhoneFilterActionHostContext,
  useAnchorVisible,
} from "@/ui/components/phone-bottom-search";
import { Button } from "@/ui/components/ui/button";
import { useTooltip } from "@/ui/components/ui/tooltip";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { hasOnScreenSkeleton } from "@/ui/hooks/use-loading-delay";
import { cn } from "@/ui/lib/cn";
import { getMotionTiming, reducedMotionList } from "@/ui/lib/motion";

export function RegisterCardHeader({
  children,
  quantity,
}: {
  children: ReactNode;
  quantity?: ReactNode;
}) {
  return (
    // The summary states its own shape, so the card's grid needs no `:has()`
    // walk to learn whether a quantity sits beside the identity.
    <div
      className="receipt-summary"
      data-weight={quantity != null ? "yes" : "none"}
    >
      <div className="receipt-identity">{children}</div>
      {quantity != null && (
        <div className="receipt-summary-weight">{quantity}</div>
      )}
    </div>
  );
}

/**
 * A year range (`2026-27`) and a reference code (`SY-267`) break at their own
 * hyphen when a meta line runs out of room, which reads as two facts. Splitting
 * on the hyphenated tokens lets each one take a nowrap span of its own, so a
 * line wraps between facts and never inside one. Shared with meta lines
 * outside register cards (the challan series dialog) that join facts with the
 * same clipped-dot pattern.
 */
const HYPHENATED_TOKEN = /([^\s·]+-[^\s·]+)/;

export function factContent(fact: string): ReactNode {
  if (!fact.includes("-")) return fact;
  return fact.split(HYPHENATED_TOKEN).map((part, index) =>
    index % 2 === 1 ? (
      <span key={index} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

export function RegisterCardFacts({
  facts,
}: {
  facts: readonly (string | null | undefined)[];
}) {
  // The first pass counts the facts and joins their full text for the
  // tooltip: a clamped meta line keeps every fact one hover away on the
  // app's own tooltip, never the browser's native bubble.
  let count = 0;
  let text = "";
  for (const fact of facts) {
    if (!fact) continue;
    count += 1;
    text += `${count > 1 ? " · " : ""}${fact}`;
  }
  const tooltip = useTooltip(count > 0 ? text : null);
  if (count === 0) return null;
  // The second pass renders the spans, so filtering, joining and mapping
  // never allocate three arrays per card, and a register renders one of
  // these per row.
  const parts: ReactNode[] = [];
  let shown = 0;
  for (const fact of facts) {
    if (!fact) continue;
    // Every fact carries its own separator dot in a fixed-width box at its
    // inline start, hidden from assistive technology. The facts row shifts
    // left by that box's width and the line clips the overhang, so the dot
    // hangs invisibly at the start of every line while the dots between
    // facts on one line stay crisp: a wrapped line begins with a word, never
    // with a dot, and no line ends on a dangling one either. The dot stays
    // outside the fact's own text element, so a reader hears the facts and
    // no dots, and an exact-text lookup still matches the fact's element.
    // A short fact keeps one line of its own, as before.
    parts.push(
      <span
        key={shown}
        className={
          fact.length <= 24
            ? "receipt-fact receipt-fact-nowrap"
            : "receipt-fact"
        }
      >
        <span aria-hidden className="receipt-fact-dot">
          {"·"}
        </span>
        <span>{factContent(fact)}</span>
      </span>,
    );
    shown += 1;
  }
  return (
    <p className="receipt-details" {...tooltip}>
      <span className="receipt-facts-row">{parts}</span>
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
    <div className="receipt-footer" data-status={status ? "yes" : "none"}>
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
  children,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const showedSkeleton = useRef(false);
  const firstRender = useRef(true);
  // Which of the two contents the card holds, so replacing one with the other
  // reads as a change rather than a first paint.
  const contentMode = useRef<"rows" | "empty" | null>(null);
  const lastRootChildren = useRef<Element[]>([]);
  const lastSwitchChildren = useRef<Element[]>([]);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    // Compare direct children of the card (and of `.ui-view-switch-content`
    // when `.ui-view-switch` stays mounted across loading, rows and empty
    // states) in place. Virtualized scroll ticks only mutate rows inside the
    // list or table, leaving these structural children unchanged so scrolling
    // skips both array copies and DOM queries.
    const domChildren = root.children;
    const prevRoot = lastRootChildren.current;
    let sameStructure = prevRoot.length === domChildren.length;
    let switchContent: Element | null = null;
    for (let index = 0; index < domChildren.length; index += 1) {
      const child = domChildren[index];
      if (sameStructure && prevRoot[index] !== child) sameStructure = false;
      if (
        switchContent === null &&
        child?.classList.contains("ui-view-switch")
      ) {
        switchContent = child.firstElementChild?.classList.contains(
          "ui-view-switch-content",
        )
          ? child.firstElementChild
          : null;
      }
    }
    const switchChildren = switchContent?.children ?? null;
    const prevSwitch = lastSwitchChildren.current;
    if (sameStructure) {
      if (switchChildren === null) {
        sameStructure = prevSwitch.length === 0;
      } else {
        sameStructure = prevSwitch.length === switchChildren.length;
        for (
          let index = 0;
          sameStructure && index < switchChildren.length;
          index += 1
        ) {
          sameStructure = prevSwitch[index] === switchChildren[index];
        }
      }
    }
    if (
      sameStructure &&
      !firstRender.current &&
      !showedSkeleton.current &&
      contentMode.current !== null
    ) {
      return;
    }
    lastRootChildren.current = Array.from(domChildren);
    lastSwitchChildren.current = switchChildren
      ? Array.from(switchChildren)
      : [];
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
    const paintedCount = switchChildren
      ? switchChildren.length
      : domChildren.length;
    if (!paintedCount) {
      contentMode.current = null;
      return;
    }
    const hasEmpty = Boolean(root.querySelector('[data-slot="empty"]'));
    const mode: "rows" | "empty" = hasEmpty ? "empty" : "rows";
    const swapped =
      contentMode.current !== null && contentMode.current !== mode;
    contentMode.current = mode;
    if (!showedSkeleton.current && !handoff && !swapped) return;
    showedSkeleton.current = false;
    if (typeof root.animate !== "function") return;
    if (reducedMotionList()?.matches) return;
    const { duration, easing } = getMotionTiming("enter");
    if (duration === 0) return;
    // Opacity only: a transform would make the card a containing block and
    // break the sticky header's scroll-driven timeline. Real content settles
    // in from near-visible instead of flashing through a blank surface.
    for (const child of domChildren) {
      child.animate([{ opacity: 0.72 }, { opacity: 1 }], { duration, easing });
    }
  }, [children]);
  return (
    <div
      ref={ref}
      className={cn(
        "ui-register min-w-0 overflow-clip rounded-(--radius-surface) border border-border bg-clip-padding bg-card",
        className,
      )}
      {...props}
    >
      {children}
    </div>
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
 * a pill's slot: it wears the loaded `CountPill`'s exact height (its
 * min-height floor, meta line box and padding), so nothing shifts when the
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
      <div className="register-heading font-heading text-(length:--text-section) font-semibold tracking-(--tracking-section) text-foreground">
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

/** `SelectTrigger`'s classes (ui/select), for the static sort trigger. */
const SORT_TRIGGER_CLASS =
  "flex items-center justify-between gap-2 rounded-(--radius-control) border border-input bg-clip-padding bg-card px-(--control-px) py-1 text-(length:--text-body) text-foreground outline-none select-none disabled:pointer-events-none disabled:bg-muted disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-(--icon-size)";

/**
 * The register toolbar's loading state: the route's real toolbar chrome with
 * only the fetched count still unknown. Every control is the loaded
 * `RegisterToolbar`'s own shape and copy (search field, filter, sort and
 * view controls disabled exactly as `pending` renders them), so
 * `.register-toolbar` holds the live toolbar's box from the first paint and
 * no static control ever waits as a grey bar. Phone draws the loaded toolbar's
 * own disabled Filter / Sort circle beside the bottom-left Search circle,
 * since phone never shows the List/Board switch. Wide draws search, Filters,
 * sort and the switch.
 */
export function PendingRegisterToolbar({
  showViewControl = false,
  viewControl: suppliedViewControl,
  showFilters = true,
  description,
  title,
  srOnlyTitle = false,
  searchLabel = "Search records",
  placeholder = "Search",
  sortLabel = "Date: newest first",
  view = "list",
}: {
  showViewControl?: boolean;
  /** A screen-specific disabled view choice, such as List and Grid. */
  viewControl?: ReactNode;
  showFilters?: boolean;
  description?: string;
  /** The route's real heading, rendered as the loaded toolbar's real h2. */
  title: string;
  /**
   * Mirrors the loaded toolbar's hidden-title layout, so the count pill's slot
   * and the toolbar row keep the same box when the data lands.
   */
  srOnlyTitle?: boolean;
  /** The loaded search input's accessible name. */
  searchLabel?: string;
  /** The loaded search input's placeholder copy. */
  placeholder?: string;
  /** The register's default sort, as its first option reads. */
  sortLabel?: string;
  /** The register's initial view, for the List/Board pressed state. */
  view?: "list" | "board";
}) {
  const phone = useFormFactor();
  // Phone holds the disabled Filter / Sort circle beside the bottom-left
  // Search circle from the first frame, portalled into the shell's host, so
  // the loaded register's own circle takes over in place with zero pop-in.
  // The hidden anchor keeps the circle tied to the loading page that owns it,
  // so a hidden skeleton never hijacks the floating circle.
  const filterHost = useContext(PhoneFilterActionHostContext);
  const filterAnchorRef = useRef<HTMLSpanElement | null>(null);
  const filterPortaled = phone && filterHost !== null;
  const filterVisible = useAnchorVisible(filterAnchorRef, filterPortaled);
  const phoneFilterCircle = (
    <Button
      type="button"
      variant="outline"
      size="icon"
      shape="circle"
      className="mobile-shell-circle mobile-filter-circle"
      aria-label={showFilters ? "Filter and sort" : "Sort"}
      aria-haspopup="dialog"
      aria-expanded={false}
      disabled
    >
      {showFilters ? <ListFilter aria-hidden /> : <ArrowDownUp aria-hidden />}
    </Button>
  );
  // The wide toolbar's last control. Phone never draws it here.
  const defaultViewControl = (
    <div className="register-view-control">
      <SlidingChoiceGroup
        role="group"
        aria-label="List or board"
        className="register-view-choices segmented-choice"
      >
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={view === "list"}
          data-choice-item=""
          disabled
        >
          <SlidingChoiceIndicator active={view === "list"} />
          List
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={view === "board"}
          data-choice-item=""
          disabled
        >
          <SlidingChoiceIndicator active={view === "board"} />
          Board
        </Button>
      </SlidingChoiceGroup>
    </div>
  );
  const viewControl = showViewControl
    ? (suppliedViewControl ?? defaultViewControl)
    : null;
  return (
    <div
      className="register-tools"
      aria-hidden
      data-title-hidden={srOnlyTitle ? "true" : undefined}
    >
      <div
        className="register-heading"
        data-title-hidden={srOnlyTitle ? "true" : undefined}
      >
        <h2>{title}</h2>
        {/* The fetched count is the toolbar's only unknown. */}
        <CountPillSkeleton />
        {description && (
          <p className="register-heading-description">{description}</p>
        )}
      </div>
      {phone && (
        <>
          {/* The hidden anchor ties the disabled circle to this loading page,
              so the circle only portals while this skeleton is the one on
              screen. */}
          <span
            ref={filterAnchorRef}
            className="mobile-filter-action-anchor"
            aria-hidden="true"
            hidden
          />
          {filterHost && filterVisible
            ? createPortal(phoneFilterCircle, filterHost)
            : null}
        </>
      )}
      {!phone && (
        <div className="register-toolbar" data-loading="" aria-busy="true">
          <InputGroup className="register-search" role="search">
            <InputGroupAddon align="inline-start">
              <Search aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              aria-label={searchLabel}
              placeholder={placeholder}
              value=""
              onChange={() => {}}
              autoComplete="off"
              spellCheck={false}
              disabled
            />
          </InputGroup>
          {showFilters && (
            <Button
              type="button"
              variant="outline"
              className="register-filter-button"
              aria-label="Filters"
              aria-haspopup="dialog"
              aria-expanded={false}
              disabled
            >
              <ListFilter aria-hidden />
              Filters
            </Button>
          )}
          <button
            type="button"
            data-slot="select-trigger"
            data-size="default"
            data-layout="content"
            className={cn(SORT_TRIGGER_CLASS, "register-sort-picker")}
            aria-label="Sort records"
            disabled
          >
            <ArrowDownUp
              className="size-(--icon-size) text-muted-foreground"
              aria-hidden
            />
            <span data-slot="select-value">{sortLabel}</span>
            <ChevronDown
              className="ui-trigger-chevron text-muted-foreground size-(--icon-size)"
              aria-hidden
            />
          </button>
          {viewControl}
        </div>
      )}
    </div>
  );
}
