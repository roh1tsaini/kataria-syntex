import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Ellipsis, type LucideIcon } from "lucide-react";
import { nearestScrollContainer } from "@/ui/components/work-page";
import { Button } from "@/ui/components/ui/button";
import { FieldActionSheet } from "@/ui/components/ui/action-sheet";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/ui/components/ui/popover";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useHorizontalScrollRestore } from "@/ui/hooks/use-horizontal-scroll-restore";
import { useRegisterLayout } from "@/ui/hooks/use-register-layout";
import {
  registerKindForColumns,
  rememberRegisterColumnWidths,
  type RegisterKind,
} from "@/ui/components/register-loading";
import { REGISTER_ACTION } from "@/ui/components/register-chrome";
export {
  CountPill,
  REGISTER_ACTION,
  RegisterBar,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
} from "@/ui/components/register-chrome";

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
 * A wide row renders both action groups and CSS paints one: the full labelled
 * group only while the register table's container reaches the content column's
 * cap and the text size stays small, the first action beside one More menu
 * everywhere else. Phone cards and board cards show the compact group alone.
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
  const button = (action: RegisterAction, group?: "full" | "compact") => {
    const Icon = action.icon;
    return (
      <Button
        key={group ? `${group}:${action.label}` : action.label}
        type="button"
        {...REGISTER_ACTION}
        className={group ? `register-row-action-${group}` : undefined}
        aria-label={action.name}
        title={action.title}
        onClick={action.onSelect}
      >
        {Icon && <Icon aria-hidden />}
        {action.label}
      </Button>
    );
  };
  const [next, ...rest] = actions;
  if (layout === "row") {
    // Both groups sit in the row and the register table's container query picks
    // one with the root's text size, so the choice never reads layout. The
    // rule hides the group it does not show with `display: none`, which also
    // takes that group out of the tab order and the accessibility tree.
    return (
      <>
        {actions.map((action) => button(action, "full"))}
        {button(next, "compact")}
        {rest.length > 0 && <RegisterMoreMenu record={record} actions={rest} />}
      </>
    );
  }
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
  const [sheetMounted, setSheetMounted] = useState(false);
  const pendingOpen = useRef(false);

  // Mount the phone action sheet only after the first tap, then flip `open`
  // synchronously before paint so Base UI still runs its `[data-starting-style]`
  // entrance animation; `onOpenChangeComplete(false)` unmounts it after exit.
  useLayoutEffect(() => {
    if (!phone) {
      pendingOpen.current = false;
      setSheetMounted(false);
      return;
    }
    if (!sheetMounted || !pendingOpen.current) return;
    pendingOpen.current = false;
    setOpen(true);
  }, [phone, sheetMounted]);

  const openPhoneSheet = () => {
    if (sheetMounted) {
      setOpen(true);
    } else {
      pendingOpen.current = true;
      setSheetMounted(true);
    }
  };

  const trigger = (
    <Button
      type="button"
      {...REGISTER_ACTION}
      className="register-more-button"
      aria-label={`More actions for ${record}`}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={phone ? openPhoneSheet : undefined}
    >
      <Ellipsis aria-hidden />
    </Button>
  );
  const renderItems = () => (
    <div
      className={phone ? "action-sheet-options" : "register-menu"}
      role="group"
      aria-label={record}
    >
      {actions.map((action) => {
        const Icon = action.icon;
        return (
          <Button
            key={action.label}
            type="button"
            variant={phone ? "outline" : "ghost"}
            className={phone ? undefined : "register-menu-item"}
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
        {sheetMounted && (
          <FieldActionSheet
            open={open}
            onOpenChange={setOpen}
            onOpenChangeComplete={(next) => {
              if (!next && !pendingOpen.current) setSheetMounted(false);
            }}
            title={record}
          >
            {renderItems()}
          </FieldActionSheet>
        )}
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
        {renderItems()}
      </PopoverContent>
    </Popover>
  );
}

const ROW_CONTROLS =
  "a, button, input, select, textarea, label, summary, [role='button'], [role='menuitem'], [role='checkbox'], [contenteditable='true']";

/**
 * How long a table keeps its feedback fades off after the last page scroll
 * frame. Two frames at 60 Hz cover the gap between a wheel's steps, and end
 * well inside one `--duration-fast` fade, so a pointer resting on a row
 * boundary once the page stops still sees its highlight fade instead of
 * snapping.
 */
const SCROLL_IDLE_MS = 32;

/**
 * A click anywhere on a body row opens the record the way its name does,
 * unless it lands on another control or ends a text selection.
 */
function openClickedRow(event: MouseEvent<HTMLDivElement>) {
  if (event.defaultPrevented || event.button !== 0) return;
  if (!(event.target instanceof Element)) return;
  if (event.target.closest(ROW_CONTROLS)) return;
  const row = event.target.closest("tbody tr");
  if (!row || !event.currentTarget.contains(row)) return;
  if (window.getSelection()?.toString()) return;
  const open = row.querySelector<HTMLElement>(".record-link");
  if (open && !open.matches(":disabled")) open.click();
}

/**
 * A keyboard focus inside a travelling cell stops clear of the pinned action
 * column. The scroller's end scroll padding only moves a control that starts
 * outside its scrollport, and a control already on screen never asks the
 * browser for a scroll, so the table moves it by the shortfall itself. The
 * control's own end scroll margin in screens.css is the room it needs: the
 * pinned column plus the strip it casts, the same length the scroller reserves
 * for a control that does arrive from outside.
 */
function clearPinnedActionColumn(event: FocusEvent<HTMLDivElement>) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const cell = target.closest("td, th");
  // A control in a pinned cell is already in view.
  if (!cell || cell.matches("td[data-actions], th.register-col-actions"))
    return;
  const control = target.closest(ROW_CONTROLS) ?? cell;
  const room =
    Number.parseFloat(getComputedStyle(control).scrollMarginInlineEnd) || 0;
  const scroller = event.currentTarget;
  const shortfall =
    control.getBoundingClientRect().right +
    room -
    (scroller.getBoundingClientRect().left + scroller.clientWidth);
  if (shortfall <= 0) return;
  scroller.scrollLeft += shortfall;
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
  const shade = useRef<HTMLDivElement>(null);
  // The page's own scroll offset, remembered from its scroll frames, so a
  // settled search never reads layout to learn where the table sits.
  const pageScroll = useRef(0);
  const previousCriteria = useRef(criteriaKey);
  /**
   * The register this table paints, resolved once from its own column labels:
   * undefined until the first layout pass, null when the labels name no
   * register. The skeleton keeps its column set beside that lookup.
   */
  const kind = useRef<RegisterKind | null | undefined>(undefined);

  // The register answers the frame's questions with attributes instead of a
  // `:has()` walk, which would re-check the register's whole ancestor chain
  // on every virtual window change.
  useRegisterLayout(viewport, "table");

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const page = nearestScrollContainer(element);
    if (page) pageScroll.current = page.scrollTop;
    // Rows slide under a resting pointer while the page scrolls, so the frame
    // skips its feedback fades for the span of one scroll and keeps the
    // scroll offset current without a layout read. Wheel steps arrive a
    // frame apart, so the state trails the last frame instead of stopping at
    // each `scrollend`.
    let scrolling = false;
    let idle = 0;
    const end = () => {
      scrolling = false;
      element.removeAttribute("data-scrolling");
    };
    const onScroll = () => {
      if (!page) return;
      pageScroll.current = page.scrollTop;
      if (!scrolling) element.setAttribute("data-scrolling", "");
      scrolling = true;
      window.clearTimeout(idle);
      idle = window.setTimeout(end, SCROLL_IDLE_MS);
    };
    // Only the page scroller is watched. A sideways scroll moves no row under
    // the pointer, and it must leave the identity divider on its own timing so
    // the divider and the shade still fade in and out together.
    page?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.clearTimeout(idle);
      page?.removeEventListener("scroll", onScroll);
      element.removeAttribute("data-scrolling");
    };
  }, []);

  // The page scrolls the rows. New criteria show the first rows: when the
  // page has scrolled past the table top, bring the table back to it. A page
  // that is not scrolled cannot have scrolled past the table, so a search
  // typed at the top reads no layout, and a scrolled page measures the live
  // offset, because a notice or a line disappearing above the table moves it
  // after the observer pass that would have cached it.
  useLayoutEffect(() => {
    const element = viewport.current;
    const page = nearestScrollContainer(element);
    if (
      previousCriteria.current !== criteriaKey &&
      element &&
      page &&
      pageScroll.current > 0
    ) {
      const offset =
        element.getBoundingClientRect().top -
        page.getBoundingClientRect().top -
        page.clientTop;
      if (offset < 0) {
        page.scrollTop += offset;
        pageScroll.current = page.scrollTop;
      }
    }
    previousCriteria.current = criteriaKey;
  }, [criteriaKey]);

  const layoutCache = useRef<{
    mode: "scroll" | "fit" | null;
    travel: string | null;
    identity: string | null;
    actions: string | null;
    shadeStart: string | null;
    shadeHeight: string | null;
    scrolled: boolean | null;
    atEnd: boolean | null;
  }>({
    mode: null,
    travel: null,
    identity: null,
    actions: null,
    shadeStart: null,
    shadeHeight: null,
    scrolled: null,
    atEnd: null,
  });

  // The sideways offset survives a hidden work pane in the shared hook; this
  // table adds its own overflow mode, header timeline and shade on top.
  const scrollRestoreOptions = useMemo(
    () => ({
      observe: (element: HTMLElement) => {
        const table = element.querySelector("table");
        return table ? [table] : null;
      },
      onLayout: (element: HTMLElement) => {
        const table = element.querySelector("table");
        if (!table) return;
        const cache = layoutCache.current;
        // Batch all DOM measurements before writing cached attributes and
        // CSS variables to avoid interleaved layout reads and writes.
        const tableWidth = table.getBoundingClientRect().width;
        const clientWidth = element.clientWidth;
        const tableHeight = table.offsetHeight;
        const headHeight = table.tHead?.offsetHeight ?? 0;
        const headRow = table.tHead?.rows[0] ?? null;
        // One read of the header row serves the pinned columns below and the
        // widths a skeleton keeps, and this pass runs on layout changes only.
        const headCells = headRow ? Array.from(headRow.cells) : [];
        const headWidths = headCells.map(
          (cell) => Math.round(cell.getBoundingClientRect().width * 100) / 100,
        );
        const identityCellWidth = headWidths[0] ?? 0;
        // The action column pins to the trailing edge, so the scroller keeps
        // its width clear on focus: that is the room a focused cell in a
        // travelling column scrolls out from under.
        const actionCellWidth = headWidths.at(-1) ?? 0;
        // A register that has painted its rows once keeps the widths those
        // rows gave its columns, so the skeleton it shows next holds the same
        // columns. The labels are also how the table names its register, since
        // the skeleton and the rows share one column set.
        if (kind.current === undefined) {
          kind.current = registerKindForColumns(
            headCells.map((cell) => cell.textContent?.trim() ?? ""),
          );
        }
        if (
          kind.current !== null &&
          headWidths.length > 0 &&
          headWidths.every((width) => width > 0)
        ) {
          rememberRegisterColumnWidths(
            kind.current,
            element.getBoundingClientRect().width,
            headWidths,
          );
        }
        // A table that fits is clipped instead of scrolled, so its header can
        // stick to the page. A wider one scrolls sideways and its header
        // follows the page through the scroll-linked rule in screens.css.
        const overflow = tableWidth > clientWidth + 0.5;
        const mode: "scroll" | "fit" = overflow ? "scroll" : "fit";
        const travel = overflow
          ? `${Math.max(0, tableHeight - headHeight)}px`
          : "";
        // The scrolled shade is one strip at the sticky first column's edge, so
        // it needs that column's width and the table's height. Both are
        // written onto the strip, never onto the scroller: an inherited
        // variable there would restyle every mounted row.
        const shadeStart = `${identityCellWidth}px`;
        const shadeHeight = `${tableHeight}px`;
        // The scroller's own keyboard focus clearance reads the pinned
        // column's measured width, so a focused control never scrolls under
        // the sticky identity cell.
        const identity = `${Math.round(identityCellWidth)}px`;
        // The trailing clearance covers the pinned action column plus the
        // shade strip it casts on its inner edge.
        const actions = `${Math.round(actionCellWidth)}px`;

        if (mode !== cache.mode) {
          cache.mode = mode;
          element.dataset.overflow = mode;
          // A table that now fits cannot sit at a sideways end, so the end
          // state clears with the mode it belonged to instead of waiting for a
          // scroll frame that will never come.
          if (mode === "fit" && cache.atEnd !== false) {
            cache.atEnd = false;
            element.removeAttribute("data-scroll-end");
          }
        }
        // The header's scroll timeline reads its travel from the element it
        // animates, which is the header row, not the scroller.
        const head = table.tHead;
        if (head && travel !== cache.travel) {
          cache.travel = travel;
          head.style.setProperty("--register-head-travel", travel);
        }
        if (identity !== cache.identity) {
          cache.identity = identity;
          element.style.setProperty("--register-identity-w", identity);
        }
        if (actions !== cache.actions) {
          cache.actions = actions;
          element.style.setProperty("--register-actions-w", actions);
        }
        const marker = shade.current;
        if (marker && shadeStart !== cache.shadeStart) {
          cache.shadeStart = shadeStart;
          marker.style.setProperty("--register-shade-start", shadeStart);
        }
        if (marker && shadeHeight !== cache.shadeHeight) {
          cache.shadeHeight = shadeHeight;
          marker.style.setProperty("--register-shade-height", shadeHeight);
        }
      },
      onScroll: (element: HTMLElement) => {
        const cache = layoutCache.current;
        const nextScrolled =
          cache.mode === "scroll" && element.scrollLeft > 0.5;
        // The pinned action column only casts its shade while data columns
        // still travel beneath it. Once the table sits at its last column
        // nothing slides under it, so the scroller states that end for the
        // strip to clear.
        const nextAtEnd =
          cache.mode === "scroll" &&
          element.scrollLeft + element.clientWidth >= element.scrollWidth - 1;
        if (nextScrolled !== cache.scrolled) {
          cache.scrolled = nextScrolled;
          element.toggleAttribute("data-scrolled", nextScrolled);
        }
        if (nextAtEnd !== cache.atEnd) {
          cache.atEnd = nextAtEnd;
          element.toggleAttribute("data-scroll-end", nextAtEnd);
        }
      },
    }),
    [],
  );
  useHorizontalScrollRestore(viewport, scrollRestoreOptions);

  return (
    // The row click only extends the record name's own button, which stays
    // the keyboard and screen-reader way in; the region keeps tab focus for
    // sideways scrolling.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- Pointer shortcut for the focusable record name button.
    <div
      ref={viewport}
      // The two pinned columns and their shade strips own both cut edges, so
      // the table paints no band of its own over either one.
      className="register-table-scroll"
      role="region"
      aria-label={label}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users must be able to scroll the table.
      tabIndex={0}
      onClick={openClickedRow}
      onFocus={clearPinnedActionColumn}
    >
      <div ref={shade} className="register-table-shade" aria-hidden="true" />
      {children}
      {footer}
    </div>
  );
}
