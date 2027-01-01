import {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import type { LucideIcon } from "lucide-react";
import { toastError } from "@kataria-syntex/app-core/toast";
import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
import { nearestScrollContainer } from "@/ui/lib/scroll-container";
import { DotsButton } from "@/ui/components/dots-button";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useHorizontalScrollRestore } from "@/ui/hooks/use-horizontal-scroll-restore";
import { useRegisterLayout } from "@/ui/hooks/use-register-layout";
import {
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
} from "@/ui/components/register-card";

export {
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
} from "@/ui/components/register-chrome";

export type MenuPoint = { x: number; y: number };

/** One thing a record lets the user do, named by its real action. */
export type RegisterAction = {
  /** Short visible name: "Send", "Receive", "Delete". */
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
 * table rows, narrow rows and phone cards alike, with every
 * action listed inside it, whatever the count, even a single one. Rohit's
 * rule: no labelled action buttons on the row.
 */
let registerMoreMenuLoaded = false;
const RegisterMoreMenu = lazyRoute(() =>
  import("@/ui/components/register-more-menu").then((module) => {
    registerMoreMenuLoaded = true;
    return { default: module.RegisterMoreMenu };
  }),
);
warmLater(RegisterMoreMenu.preload);

/**
 * The row's three-dot trigger renders once and stays mounted; the menu and
 * phone sheet chunk warms quietly and renders as a sibling anchored to the
 * trigger, so opening never remounts or drops focus from the button.
 */
function LazyRegisterMoreMenu({
  record,
  actions,
}: {
  record: string;
  actions: readonly RegisterAction[];
}) {
  const phone = useFormFactor();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const triggerId = useId();
  const [open, setOpen] = useState(false);
  /** Where a right-click asked for the menu; the button opens it at itself. */
  const [point, setPoint] = useState<MenuPoint | null>(null);
  const [mounted, setMounted] = useState(false);
  const [pending, setPending] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const preload = useCallback(() => {
    if (registerMoreMenuLoaded) return;
    void RegisterMoreMenu.preload().catch(() => {});
  }, []);
  const label = `More actions for ${record}`;
  const show = (at: MenuPoint | null) => {
    setPoint(at);
    if (registerMoreMenuLoaded) {
      setMounted(true);
      setOpen(true);
      return;
    }
    if (pending) return;
    setPending(true);
    void RegisterMoreMenu.preload()
      .then(() => {
        if (!mountedRef.current) return;
        setMounted(true);
        setOpen(true);
      })
      .catch(() => {
        if (mountedRef.current)
          toastError("Could not open the menu", "Try again.");
      })
      .finally(() => {
        if (mountedRef.current) setPending(false);
      });
  };
  return (
    <>
      <DotsButton
        place="row"
        busy={pending}
        ref={triggerRef}
        id={triggerId}
        className="register-more-button"
        aria-label={label}
        aria-haspopup={phone ? "dialog" : "menu"}
        aria-expanded={open}
        aria-busy={pending || undefined}
        disabled={pending}
        onPointerEnter={preload}
        onFocus={preload}
        onClick={(event) => {
          event.stopPropagation();
          if (open) {
            setOpen(false);
            return;
          }
          show(null);
        }}
        onContextMenu={(event) => {
          if (phone) return;
          event.preventDefault();
          event.stopPropagation();
          show({ x: event.clientX, y: event.clientY });
        }}
      />
      {mounted && (
        <LazyLoadBoundary
          fallback={null}
          onError={() => {
            setMounted(false);
            setOpen(false);
          }}
        >
          <Suspense fallback={null}>
            <RegisterMoreMenu
              record={record}
              actions={actions}
              open={open}
              onOpenChange={setOpen}
              anchorRef={triggerRef}
              point={point}
              triggerId={triggerId}
            />
          </Suspense>
        </LazyLoadBoundary>
      )}
    </>
  );
}

/**
 * A right-click on a table row or a board card opens that record's own
 * three-dot menu, at the pointer. A touch keeps its long press, and a click on
 * selected text keeps the browser's menu with Copy.
 */
export function openRowMenu(event: ReactMouseEvent<HTMLElement>) {
  const { nativeEvent, target } = event;
  if (!(target instanceof Element) || event.defaultPrevented) return;
  if (
    nativeEvent instanceof PointerEvent &&
    nativeEvent.pointerType === "touch"
  )
    return;
  if (window.getSelection()?.toString()) return;
  const button = target
    .closest("tbody tr, .board-card")
    ?.querySelector(".register-more-button");
  if (!button) return;
  event.preventDefault();
  button.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: event.clientX,
      clientY: event.clientY,
    }),
  );
}

export function RegisterActions({
  record,
  actions,
}: {
  record: string;
  actions: readonly RegisterAction[];
}) {
  if (!actions.length) return null;
  return <LazyRegisterMoreMenu record={record} actions={actions} />;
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
function openClickedRow(event: ReactMouseEvent<HTMLDivElement>) {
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
  // The register answers the frame's questions with attributes instead of a
  // `:has()` walk, which would re-check the register's whole ancestor chain
  // on every virtual window change.
  useRegisterLayout(viewport);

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
        // This pass runs on layout changes only.
        const headCells = headRow ? Array.from(headRow.cells) : [];
        const headWidths = headCells.map(
          (cell) => Math.round(cell.getBoundingClientRect().width * 100) / 100,
        );
        const identityCellWidth = headWidths[0] ?? 0;
        // The action column pins to the trailing edge, so the scroller keeps
        // its width clear on focus: that is the room a focused cell in a
        // travelling column scrolls out from under.
        const actionCellWidth = headWidths.at(-1) ?? 0;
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
          element.parentElement?.style.setProperty(
            "--register-identity-w",
            identity,
          );
        }
        if (actions !== cache.actions) {
          cache.actions = actions;
          element.style.setProperty("--register-actions-w", actions);
          element.parentElement?.style.setProperty(
            "--register-actions-w",
            actions,
          );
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
    <div className="register-table-frame">
      {/* The row click only extends the record name's own button, which stays
          the keyboard and screen-reader way in; the region keeps tab focus for
          sideways scrolling. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- Pointer shortcut for the focusable record name button. */}
      <div
        ref={viewport}
        className="register-table-scroll"
        role="region"
        aria-label={label}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users must be able to scroll the table.
        tabIndex={0}
        onClick={openClickedRow}
        onContextMenu={openRowMenu}
        onFocus={clearPinnedActionColumn}
      >
        {children}
        {footer}
      </div>
    </div>
  );
}
