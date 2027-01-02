import {
  useContext,
  useRef,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ArrowDownUp, ChevronDown, ListFilter, Search } from "lucide-react";
import { fmtInt } from "@kataria-syntex/shared/format";
import type { DateRange } from "@kataria-syntex/app-core/date-range";
import { DateRangePicker } from "@/ui/components/date-range-picker";
import { Skeleton } from "@/ui/components/motion";
import {
  PhoneFilterActionHostContext,
  useAnchorVisible,
} from "@/ui/components/phone-bottom-search";
import { Button } from "@/ui/components/ui/button";
import { SELECT_TRIGGER_CLASS } from "@/ui/lib/select-trigger-class";
import { useTooltip } from "@/ui/components/ui/tooltip";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { usePinnedRows } from "@/ui/hooks/use-pinned-rows";
import { cn } from "@/ui/lib/cn";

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

function factContent(fact: string): ReactNode {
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

/** A fact that is bad news, such as lost cones, in the destructive ink. */
type BadFact = { bad: string };

export function RegisterCardFacts({
  facts,
}: {
  facts: readonly (string | BadFact | false | null | undefined)[];
}) {
  // The first pass counts the facts and joins their full text for the
  // tooltip: a clamped meta line keeps every fact one hover away on the
  // app's own tooltip, never the browser's native bubble.
  let count = 0;
  let text = "";
  for (const fact of facts) {
    if (!fact) continue;
    count += 1;
    text += `${count > 1 ? " · " : ""}${typeof fact === "string" ? fact : fact.bad}`;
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
    const text = typeof fact === "string" ? fact : fact.bad;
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
          text.length <= 24
            ? "receipt-fact receipt-fact-nowrap"
            : "receipt-fact"
        }
      >
        <span aria-hidden className="receipt-fact-dot">
          {"·"}
        </span>
        <span className={text === fact ? undefined : "text-destructive"}>
          {factContent(text)}
        </span>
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
 * Shared surface for table rows, cards and empty states. Rows take the place of
 * their own loading frame without a fade: the two are the same shape, so a
 * second motion would only read as a blink.
 */
export function RegisterCard({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <>
      {/* The card's top edge over its pinned heading row (screens.css). */}
      <div className="register-cap" aria-hidden />
      <div
        className={cn(
          "ui-register min-w-0 overflow-clip rounded-(--radius-surface) border border-border bg-clip-padding bg-card",
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </>
  );
}

/**
 * The figure on a tab or section chip. The pill stands from the first paint,
 * empty until the figure arrives, so a chip never widens and pushes the chips
 * beside it.
 */
export function ChipCount({ value }: { value?: number }) {
  return (
    <span
      className="section-chip-count"
      aria-hidden={value === undefined || undefined}
    >
      {value === undefined ? "\u2007" : fmtInt(value)}
    </span>
  );
}

/** The count's loading placeholder, one text line inside the fixed-height
 *  count line, so nothing shifts when the real count lands. */
export function CountSkeleton() {
  return <Skeleton className="inline-block h-[1em] w-20 align-middle" />;
}

/**
 * The register toolbar's loading state: the route's real toolbar chrome with
 * only the fetched count still unknown. Every control is the loaded
 * `RegisterToolbar`'s own shape and copy (search field, filter, sort and
 * view controls disabled exactly as `pending` renders them), so
 * `.register-toolbar` holds the live toolbar's box from the first paint and
 * no static control ever waits as a grey bar. Phone draws the loaded toolbar's
 * own disabled Filter / Sort circle beside the bottom-left Search circle. Wide
 * draws search, Filters, sort and the screen's view choice.
 */
export function PendingRegisterToolbar({
  viewControl,
  showFilters = true,
  showSort = true,
  title,
  searchLabel = "Search records",
  placeholder = "Search",
  sortLabel = "Date: newest first",
  sortChars = sortLabel.length,
  actions,
  lead,
  pinLead = false,
  figures,
  hideCount = false,
  countEnd,
  range,
}: {
  /** A screen-specific disabled view choice, such as List and Grid. */
  viewControl?: ReactNode;
  showFilters?: boolean;
  /** False for a register with one fixed order, which draws no sort control. */
  showSort?: boolean;
  /** The route's real heading, rendered as the loaded toolbar's real h2. */
  title: string;
  /** The loaded search input's accessible name. */
  searchLabel?: string;
  /** The loaded search input's placeholder copy. */
  placeholder?: string;
  /** The register's default sort, as its first option reads. */
  sortLabel?: string;
  /**
   * The length of the register's longest sort label. The loaded control is as
   * wide as that label, so the disabled one takes the same width.
   */
  sortChars?: number;
  /** Disabled page actions that sit at the toolbar row's end on wide. */
  actions?: ReactNode;
  /** Chips that sit above the control line at every width. */
  lead?: ReactNode;
  /** Keeps the chips pinned with the control line on a PC. */
  pinLead?: boolean;
  /** Figures strip, summary table or one-line note between the control line
   *  and the count line. */
  figures?: ReactNode;
  /** Omits the count line while loading (used by the wide board, where each
   *  column header owns its own count). */
  hideCount?: boolean;
  /** A control at the far end of the count line, such as Select. */
  countEnd?: ReactNode;
  /** The loaded toolbar's date range, disabled, with the choice that stands. */
  range?: { label: string; value: DateRange };
}) {
  const phone = useFormFactor();
  const pinnedRef = usePinnedRows(phone);
  const rangeControl = range && (
    <DateRangePicker {...range} onChange={() => {}} disabled />
  );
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
      aria-label={
        !showSort ? "Filters" : showFilters ? "Filter and sort" : "Sort"
      }
      aria-haspopup="dialog"
      aria-expanded={false}
      disabled
    >
      {showFilters ? <ListFilter aria-hidden /> : <ArrowDownUp aria-hidden />}
    </Button>
  );
  const leadRow = lead && <div className="register-lead">{lead}</div>;
  return (
    <div
      ref={phone ? pinnedRef : undefined}
      className="register-tools phone-pinned"
      aria-hidden
    >
      {!pinLead && leadRow}
      <div
        ref={phone ? undefined : pinnedRef}
        className="register-bar"
        data-has-actions={actions ? "true" : undefined}
        data-has-lead={pinLead && lead ? "true" : undefined}
      >
        {pinLead && leadRow}
        <div className="register-heading">
          <h2>{title}</h2>
          {actions && <div className="register-heading-actions">{actions}</div>}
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
            {filterHost && filterVisible && (showFilters || showSort)
              ? createPortal(phoneFilterCircle, filterHost)
              : null}
          </>
        )}
        {!phone && (
          <div
            className="register-toolbar"
            data-loading=""
            aria-busy="true"
            style={{ "--register-sort-ch": sortChars } as CSSProperties}
          >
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
            {rangeControl}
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
            {showSort && (
              <button
                type="button"
                data-slot="select-trigger"
                data-size="default"
                data-layout="content"
                className={cn(SELECT_TRIGGER_CLASS, "register-sort-picker")}
                aria-label="Sort records"
                disabled
              >
                <ArrowDownUp
                  className="size-(--icon-size) text-muted-foreground"
                  aria-hidden
                />
                <span
                  data-slot="select-value"
                  className="ui-select-value flex flex-1 text-left"
                >
                  {sortLabel}
                </span>
                <ChevronDown
                  className="ui-trigger-chevron text-muted-foreground size-(--icon-size)"
                  aria-hidden
                />
              </button>
            )}
            {viewControl}
          </div>
        )}
      </div>
      {figures && <div className="register-figures">{figures}</div>}
      {!hideCount && (
        <PendingStatusLine
          trailing={countEnd}
          pinned={phone ? rangeControl : undefined}
        />
      )}
    </div>
  );
}

/** The count line while its register loads: the count is the only unknown. */
function PendingStatusLine({
  trailing,
  pinned,
}: {
  trailing?: ReactNode;
  /** A control that holds the line's far end, as the loaded line does. */
  pinned?: ReactNode;
}) {
  const line = (
    <div className="register-status-line">
      <span className="register-result-count">
        <CountSkeleton />
      </span>
      {trailing && <span className="register-count-end">{trailing}</span>}
    </div>
  );
  if (!pinned) return line;
  return (
    <div className="register-status-row">
      {line}
      {pinned}
    </div>
  );
}
