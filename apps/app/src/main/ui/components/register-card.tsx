import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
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
export {
  CountPill,
  RegisterBar,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
} from "@/ui/components/register-chrome";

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

  const layoutCache = useRef<{
    mode: "scroll" | "fit" | null;
    travel: string | null;
    identityWidth: string | null;
    identityHeight: string | null;
    scrolled: boolean | null;
  }>({
    mode: null,
    travel: null,
    identityWidth: null,
    identityHeight: null,
    scrolled: null,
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
        const identityCell = table.tHead?.rows[0]?.cells[0] ?? null;
        const identityCellWidth = identityCell
          ? identityCell.getBoundingClientRect().width
          : 0;

        // A table that fits is clipped instead of scrolled, so its header can
        // stick to the page. A wider one scrolls sideways and its header
        // follows the page through the scroll-linked rule in screens.css.
        const overflow = tableWidth > clientWidth + 0.5;
        const mode: "scroll" | "fit" = overflow ? "scroll" : "fit";
        const travel = overflow
          ? `${Math.max(0, tableHeight - headHeight)}px`
          : "";
        // The scrolled shade is one strip at the sticky first column's edge, so
        // it needs that column's width and the table's height.
        const identityWidth = `${identityCellWidth}px`;
        const identityHeight = `${tableHeight}px`;

        if (mode !== cache.mode) {
          cache.mode = mode;
          element.dataset.overflow = mode;
        }
        if (travel !== cache.travel) {
          cache.travel = travel;
          element.style.setProperty("--register-head-travel", travel);
        }
        if (identityWidth !== cache.identityWidth) {
          cache.identityWidth = identityWidth;
          element.style.setProperty("--register-identity-width", identityWidth);
        }
        if (identityHeight !== cache.identityHeight) {
          cache.identityHeight = identityHeight;
          element.style.setProperty(
            "--register-identity-height",
            identityHeight,
          );
        }
      },
      onScroll: (element: HTMLElement) => {
        const cache = layoutCache.current;
        const nextScrolled =
          cache.mode === "scroll" && element.scrollLeft > 0.5;
        if (nextScrolled === cache.scrolled) return;
        cache.scrolled = nextScrolled;
        element.toggleAttribute("data-scrolled", nextScrolled);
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
      className="register-table-scroll"
      role="region"
      aria-label={label}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users must be able to scroll the table.
      tabIndex={0}
      onClick={openClickedRow}
    >
      {children}
      {footer}
    </div>
  );
}
