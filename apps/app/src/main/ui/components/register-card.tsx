import {
  useLayoutEffect,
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
import { createLayoutFrame } from "@/ui/lib/layout-frame";
export {
  CountPill,
  RegisterBar,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  RegisterToolbarSkeleton,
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
    // The scroll handler reads no layout: the observer caches the widths it
    // needs so a sideways scroll only touches scrollLeft.
    let width = 0;
    let identityWidth = 0;
    const sync = () => {
      width = element.clientWidth;
      if (!width) {
        visible = false;
        return;
      }
      // A table that fits is clipped instead of scrolled, so its header can
      // stick to the page. A wider one scrolls sideways and its header
      // follows the page through the scroll-linked rule in screens.css.
      const overflow = table.getBoundingClientRect().width > width + 0.5;
      const mode = overflow ? "scroll" : "fit";
      const currentMode = element.dataset.overflow;
      const tableHeight = table.offsetHeight;
      const travel = overflow
        ? `${Math.max(0, tableHeight - (table.tHead?.offsetHeight ?? 0))}px`
        : "";
      // The scrolled shade is one strip at the sticky first column's edge, so
      // it needs that column's width and the table's height.
      const identityCell = table.tHead?.rows[0]?.cells[0] ?? null;
      const nextIdentityWidth = identityCell
        ? identityCell.getBoundingClientRect().width
        : 0;
      // Read geometry before changing the overflow mode or header timeline.
      const left = visible && mode === currentMode ? element.scrollLeft : null;
      if (mode !== currentMode) element.dataset.overflow = mode;
      if (element.style.getPropertyValue("--register-head-travel") !== travel) {
        element.style.setProperty("--register-head-travel", travel);
      }
      if (identityWidth !== nextIdentityWidth) {
        identityWidth = nextIdentityWidth;
        element.style.setProperty(
          "--register-identity-width",
          `${identityWidth}px`,
        );
      }
      const identityHeight = `${tableHeight}px`;
      if (
        element.style.getPropertyValue("--register-identity-height") !==
        identityHeight
      ) {
        element.style.setProperty("--register-identity-height", identityHeight);
      }
      if (!visible) {
        if (scrollLeft.current) element.scrollLeft = scrollLeft.current;
        visible = true;
      }
      element.toggleAttribute(
        "data-scrolled",
        overflow && (left ?? element.scrollLeft) > 0.5,
      );
    };
    const remember = () => {
      if (visible && width) {
        scrollLeft.current = element.scrollLeft;
        element.toggleAttribute("data-scrolled", element.scrollLeft > 0.5);
      }
    };
    // Switching the overflow mode adds or removes this scroller's own
    // scrollbar, which resizes the box the observer watches. Doing that inside
    // the callback makes the browser report a resize loop, so the write waits
    // for the next frame; it still lands before paint.
    const frame = createLayoutFrame(sync);
    sync();
    const observer = new ResizeObserver(frame.schedule);
    observer.observe(element);
    observer.observe(table);
    element.addEventListener("scroll", remember, { passive: true });
    return () => {
      observer.disconnect();
      frame.cancel();
      element.removeEventListener("scroll", remember);
    };
  }, []);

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
