import {
  Fragment,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { Menu } from "@base-ui/react/menu";
import { Ellipsis, type LucideIcon } from "lucide-react";
import { nearestScrollContainer } from "@/ui/components/work-page";
import { Button } from "@/ui/components/ui/button";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { FieldActionSheet } from "@/ui/components/ui/action-sheet";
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
  /** Runs when the action is chosen. Optional when `href` navigates instead. */
  onSelect?: () => void;
  /**
   * Opens this in-app route when chosen, rendered as a real link inside the
   * menu so the link cursor and open-in-new-tab work. Pass instead of, or
   * beside, `onSelect`.
   */
  href?: string;
  /**
   * Destructive actions (Delete, Remove, Revoke, Turn off, Disable) take the
   * destructive tone, and a hairline separates them from the action above.
   */
  destructive?: boolean;
  /** A disabled action stays listed in the menu but cannot be chosen. */
  disabled?: boolean;
};

/**
 * A record's actions render as ONE three-dot menu on every viewport, wide
 * table rows, narrow rows, phone cards and board cards alike, with every
 * action listed inside it, whatever the count, even a single one. Rohit's
 * rule: no labelled action buttons on the row. A future review can promote
 * leading actions back onto the row with `pinnedCount`, one line per
 * register.
 */
export function RegisterActions({
  record,
  actions,
  pinnedCount = 0,
}: {
  record: string;
  actions: readonly RegisterAction[];
  /**
   * Retained so every existing call site keeps passing it. The menu itself
   * answers phone vs wide through `useFormFactor`, and the row vs card frame
   * styles through its own CSS context, so the prop changes no rendering.
   */
  layout: "row" | "card";
  /**
   * How many leading actions stay inline beside the three-dot menu, rendered
   * as the labelled register capsule. Defaults to 0: every action sits inside
   * the menu.
   */
  pinnedCount?: number;
}) {
  if (!actions.length) return null;
  const pinned = actions.slice(0, pinnedCount);
  const rest = actions.slice(pinnedCount);
  return (
    <>
      {pinned.map((action) => (
        <PinnedRegisterAction key={action.label} action={action} />
      ))}
      {rest.length > 0 && <RegisterMoreMenu record={record} actions={rest} />}
    </>
  );
}

/**
 * A simple card's title row: the name (and any secondary line) in one text
 * block beside the record's actions, so the three-dot menu sits at the top
 * right of the card instead of floating in a footer row of its own under a
 * short name. Cards with a status or badge bar keep the shared footer
 * instead. The text block wraps inside its own track, so a long name never
 * runs under the menu, and the head actions lift above the title's stretched
 * hit area exactly like the footer's do.
 */
export function RegisterCardHead({
  children,
  actions,
}: {
  /** The title button and any secondary line, in one wrapping text block. */
  children: ReactNode;
  /** The row's actions, normally one `RegisterActions` three-dot menu. */
  actions: ReactNode;
}) {
  return (
    <div className="receipt-card-head">
      <div className="receipt-card-head-text">{children}</div>
      <div className="receipt-card-head-actions">{actions}</div>
    </div>
  );
}

/**
 * A pinned action renders as the labelled register capsule beside the menu,
 * the shape row actions wore before every action moved inside the menu.
 */
function PinnedRegisterAction({ action }: { action: RegisterAction }) {
  const Icon = action.icon;
  // An optional extra hint rides the app's own tooltip on hover and keyboard
  // focus, never the browser's native bubble; the aria-label already names
  // the action, so the hint stays out of the accessible name.
  const tooltip = useTooltip(action.title ?? null);
  return (
    <Button
      {...REGISTER_ACTION}
      {...(action.href
        ? { render: <Link to={action.href} /> }
        : { type: "button" as const, onClick: () => action.onSelect?.() })}
      className="register-row-action-pinned"
      aria-label={action.name}
      {...tooltip}
      disabled={action.disabled}
    >
      {Icon && <Icon aria-hidden />}
      {action.label}
    </Button>
  );
}

/** One action inside the wide three-dot menu. */
function RegisterMenuAction({ action }: { action: RegisterAction }) {
  const Icon = action.icon;
  const tooltip = useTooltip(action.title ?? null);
  return (
    <Menu.Item
      disabled={action.disabled}
      className="register-menu-item ui-menu-item"
      data-destructive={action.destructive || undefined}
      aria-label={action.name}
      {...tooltip}
      {...(action.href ? { render: <Link to={action.href} /> } : {})}
      onClick={() => action.onSelect?.()}
    >
      {Icon && <Icon aria-hidden />}
      <span>{action.label}</span>
    </Menu.Item>
  );
}

/** One action inside the phone action sheet; choosing it closes the sheet. */
function RegisterSheetAction({
  action,
  onDone,
}: {
  action: RegisterAction;
  onDone: () => void;
}) {
  const Icon = action.icon;
  const tooltip = useTooltip(action.title ?? null);
  return (
    <Button
      {...(action.href
        ? { render: <Link to={action.href} /> }
        : { type: "button" as const })}
      variant={action.destructive ? "destructive-outline" : "outline"}
      disabled={action.disabled}
      aria-label={action.name}
      {...tooltip}
      onClick={() => {
        if (action.disabled) return;
        onDone();
        action.onSelect?.();
      }}
    >
      {Icon && <Icon aria-hidden />}
      {action.label}
    </Button>
  );
}

/**
 * The single three-dot menu behind a record's actions. Wide viewports open an
 * anchored Base UI menu, the same menu family `MoreMenu` uses, so arrow keys,
 * Enter, Escape and Tab all behave the way every other app menu does; phones
 * open the field action sheet. Clicking the trigger or an item never reaches
 * the parent row: both stop propagation, and the wide popup is portalled
 * outside the row entirely.
 */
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

  const label = `More actions for ${record}`;
  // The wide menu trigger supplies its own menu semantics through
  // Menu.Trigger; only the phone sheet, a dialog, states its own here.
  const trigger = (
    <Button
      type="button"
      variant="outline"
      size="icon"
      shape="circle"
      className="register-more-button"
      aria-label={label}
      {...(phone
        ? { "aria-haspopup": "dialog" as const, "aria-expanded": open }
        : {})}
      onClick={(event) => {
        // The row behind the trigger opens the record on click; the menu
        // never does. Base UI composes its own trigger handler with this one.
        event.stopPropagation();
        if (phone) openPhoneSheet();
      }}
    >
      <Ellipsis aria-hidden />
    </Button>
  );

  /**
   * A hairline lands before a destructive action that follows a
   * non-destructive one, so Delete or Turn off link never sits flush against
   * the safe action above it.
   */
  const dividerBefore = (index: number) =>
    index > 0 &&
    Boolean(actions[index].destructive) &&
    !actions[index - 1].destructive;

  const renderMenuItems = () =>
    actions.map((action, index) => {
      return (
        <Fragment key={action.label}>
          {dividerBefore(index) && (
            <Menu.Separator className="register-menu-divider" />
          )}
          <RegisterMenuAction action={action} />
        </Fragment>
      );
    });

  const renderSheetItems = () => (
    <div className="action-sheet-options" role="group" aria-label={record}>
      {actions.map((action) => (
        <RegisterSheetAction
          key={action.label}
          action={action}
          onDone={() => setOpen(false)}
        />
      ))}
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
            {renderSheetItems()}
          </FieldActionSheet>
        )}
      </>
    );
  return (
    <Menu.Root open={open} onOpenChange={setOpen}>
      <Menu.Trigger render={trigger} />
      <Menu.Portal>
        <Menu.Positioner
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="isolate z-50"
        >
          <Menu.Popup
            aria-label={label}
            data-slot="menu-content"
            className="register-menu-popover z-50"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="register-menu">{renderMenuItems()}</div>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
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
    // the pointer.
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
    maxScroll: number;
    scrolled: boolean | null;
    atEnd: boolean | null;
  }>({
    mode: null,
    travel: null,
    identity: null,
    actions: null,
    maxScroll: 0,
    scrolled: null,
    atEnd: null,
  });

  // The sideways offset survives a hidden work pane in the shared hook; this
  // table adds its own overflow mode and header timeline on top.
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
        const maxScroll = Math.max(
          0,
          element.scrollWidth - element.clientWidth,
        );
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
        // The scroller's own keyboard focus clearance reads the pinned
        // column's measured width, so a focused control never scrolls under
        // the sticky identity cell.
        const identity = `${Math.round(identityCellWidth)}px`;
        // The trailing clearance covers the pinned action column.
        const actions = `${Math.round(actionCellWidth)}px`;

        cache.maxScroll = maxScroll;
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
      },
      onScroll: (element: HTMLElement) => {
        const cache = layoutCache.current;
        const nextScrolled =
          cache.mode === "scroll" && element.scrollLeft > 0.5;
        // The pinned action column only answers travelling data columns
        // while there are any left. Once the table sits at its last column
        // nothing slides under it, so the scroller states that end too.
        const nextAtEnd =
          cache.mode === "scroll" && element.scrollLeft >= cache.maxScroll - 1;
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
      // The two pinned columns own both cut edges, so the table paints no
      // band of its own over either one.
      className="register-table-scroll"
      role="region"
      aria-label={label}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users must be able to scroll the table.
      tabIndex={0}
      onClick={openClickedRow}
      onFocus={clearPinnedActionColumn}
    >
      {children}
      {footer}
    </div>
  );
}
