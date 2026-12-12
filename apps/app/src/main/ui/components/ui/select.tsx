import * as React from "react";
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { cn } from "@/ui/lib/cn";
import { useScrollEdgeFade } from "@/ui/lib/scroll-edge-fades";
import { ChevronDown, Check } from "lucide-react";
import {
  FieldActionSheet,
  useSmallScreen,
} from "@/ui/components/ui/action-sheet";
import { Input } from "./input";
import "./primitives.css";
import { foldSearch } from "@kataria-syntex/shared/format";

type SelectProps<Value, Multiple extends boolean | undefined> = Omit<
  SelectPrimitive.Root.Props<Value, Multiple>,
  "onOpenChange"
> & {
  onOpenChange?: (open: boolean) => void;
  sheetTitle?: string;
  sheetKeepMounted?: boolean;
  sheetForceOverlay?: boolean;
  /** The opener element, for a select that mounts already open (a lazy
   *  trigger swapped for the real one): `onOpenChange` never fires for that
   *  first open, so the sheet would have nowhere to return focus to. */
  triggerRef?: React.RefObject<HTMLElement | null>;
};

function nodeText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean")
    return "";
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join(" ");
  if (React.isValidElement<{ children?: React.ReactNode }>(node))
    return nodeText(node.props.children);
  return "";
}

function filterOptions(children: React.ReactNode, query: string) {
  let count = 0;
  let visibleCount = 0;
  const walk = (nodes: React.ReactNode): React.ReactNode =>
    React.Children.map(nodes, (child) => {
      if (!React.isValidElement<SelectPrimitive.Item.Props>(child))
        return child;
      if (child.type === SelectItem) {
        count += 1;
        const visible =
          !query || foldSearch(nodeText(child.props.children)).includes(query);
        if (visible) visibleCount += 1;
        // Keep Select's registered items mounted while the query changes.
        return visible
          ? child
          : React.cloneElement(child, { hidden: true, disabled: true });
      }
      return child.props.children === undefined
        ? child
        : React.cloneElement(child, undefined, walk(child.props.children));
    });
  return { options: walk(children), count, visibleCount };
}

type SelectSheetContextValue = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  smallScreen: boolean;
  title?: string;
  keepMounted?: boolean;
  forceOverlay?: boolean;
  selectedLabel?: string;
  query: string;
  setQuery: (query: string) => void;
  triggerRef: React.RefObject<HTMLElement | null>;
};

const SelectSheetContext = React.createContext<SelectSheetContextValue | null>(
  null,
);

function selectedOptionLabel(
  items: unknown,
  value: unknown,
): string | undefined {
  if (!Array.isArray(items)) return undefined;
  const selected: unknown = items.find(
    (item: unknown) =>
      typeof item === "object" &&
      item !== null &&
      "value" in item &&
      item.value === value,
  );
  if (
    typeof selected === "object" &&
    selected !== null &&
    "label" in selected &&
    typeof selected.label === "string"
  )
    return selected.label;
  return undefined;
}

function Select<Value, Multiple extends boolean | undefined = false>({
  sheetTitle,
  sheetKeepMounted,
  sheetForceOverlay,
  triggerRef: externalTriggerRef,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  modal = true,
  ...props
}: SelectProps<Value, Multiple>) {
  const smallScreen = useSmallScreen();
  const [internalOpen, setInternalOpen] = React.useState(defaultOpen);
  const [query, setQuery] = React.useState("");
  const internalTriggerRef = React.useRef<HTMLElement | null>(null);
  const triggerRef = externalTriggerRef ?? internalTriggerRef;
  const open = openProp ?? internalOpen;

  // A select that mounts already open never sees the opening event that
  // records its trigger, so seed the ref from the expanded trigger in the
  // DOM. The caller-supplied ref (when given) is already attached.
  React.useLayoutEffect(() => {
    if (!open || triggerRef.current) return;
    triggerRef.current = document.querySelector<HTMLElement>(
      '[data-slot="select-trigger"][aria-expanded="true"]',
    );
  }, [open, triggerRef]);
  const selectedLabel = selectedOptionLabel(
    props.items,
    props.value ?? props.defaultValue,
  );

  const handleOpenChange = React.useCallback(
    (
      nextOpen: boolean,
      details?: SelectPrimitive.Root.OpenChangeEventDetails,
    ) => {
      if (!nextOpen && details?.reason === "escape-key")
        details.event.preventDefault();
      if (nextOpen) {
        const target = details?.event.target;
        triggerRef.current =
          target instanceof Element
            ? target.closest<HTMLElement>('[data-slot="select-trigger"]')
            : null;
      }
      setQuery("");
      if (openProp === undefined) setInternalOpen(nextOpen);
      onOpenChange?.(nextOpen);
    },
    [openProp, onOpenChange, triggerRef],
  );

  // One context value per change: a fresh object per render re-rendered every
  // trigger and sheet that reads it, even when nothing it holds had changed.
  const sheetContext = React.useMemo<SelectSheetContextValue>(
    () => ({
      open,
      onOpenChange: handleOpenChange,
      smallScreen,
      title: sheetTitle,
      keepMounted: sheetKeepMounted,
      forceOverlay: sheetForceOverlay,
      selectedLabel,
      query,
      setQuery,
      triggerRef,
    }),
    [
      open,
      handleOpenChange,
      smallScreen,
      sheetTitle,
      sheetKeepMounted,
      sheetForceOverlay,
      selectedLabel,
      query,
      triggerRef,
    ],
  );

  return (
    <SelectSheetContext.Provider value={sheetContext}>
      <SelectPrimitive.Root
        {...props}
        open={open}
        onOpenChange={handleOpenChange}
        modal={smallScreen && sheetTitle ? false : modal}
      />
    </SelectSheetContext.Provider>
  );
}

function SelectValue({ className, ...props }: SelectPrimitive.Value.Props) {
  return (
    <SelectPrimitive.Value
      data-slot="select-value"
      className={cn("ui-select-value flex flex-1 text-left", className)}
      {...props}
    />
  );
}

/** Field-shaped choice trigger; shared with pickers that open a phone sheet. */
export const SELECT_TRIGGER_CLASS =
  "ui-select-trigger flex items-center justify-between gap-2 rounded-(--radius-control) border border-input bg-clip-padding bg-card px-(--control-px) py-1 text-(length:--text-body) text-foreground outline-none select-none hover:border-(--input-hover) hover:bg-(--surface-hover) disabled:pointer-events-none disabled:bg-muted disabled:opacity-45 aria-invalid:border-destructive data-placeholder:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0";

/**
 * The row that adds a new record at the end of a list menu or choice sheet,
 * such as Add company. Pair it with a ghost `Button` under the menu's own
 * divider, or put `ui-menu-add-row` on a select, menu or combobox item on its
 * own: that class supplies primary text at rest and the accent fill and accent
 * text a highlighted option shows on hover, highlight, press and keyboard
 * focus.
 */
export const MENU_ADD_ROW_CLASS =
  "ui-menu-add-row w-full justify-start gap-2 rounded-(--radius-menu-item) px-3 font-medium";

function SelectTrigger({
  className,
  size = "default",
  layout = "content",
  children,
  required,
  "aria-required": ariaRequired,
  ...props
}: SelectPrimitive.Trigger.Props & {
  size?: "sm" | "default" | "icon";
  layout?: "content" | "field";
  required?: boolean;
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      data-layout={layout}
      aria-required={ariaRequired ?? (required ? "true" : undefined)}
      className={cn(
        SELECT_TRIGGER_CLASS,
        size === "icon"
          ? "size-(--control-h) justify-center rounded-(--radius-full) p-0 [&_svg:not([class*='size-'])]:size-(--icon-size) [&>svg:last-of-type]:hidden"
          : "[&_svg:not([class*='size-'])]:size-(--icon-size)",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon
        render={
          <ChevronDown className="ui-trigger-chevron text-muted-foreground size-(--icon-size)" />
        }
      />
    </SelectPrimitive.Trigger>
  );
}

type SelectContentProps = SelectPrimitive.Popup.Props &
  Pick<
    SelectPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset" | "alignItemWithTrigger"
  > & { footer?: React.ReactNode };

function SelectContent({
  className,
  children,
  footer,
  side = "bottom",
  sideOffset = 4,
  align = "start",
  alignOffset = 0,
  alignItemWithTrigger = true,
  ...props
}: SelectContentProps) {
  const sheet = React.useContext(SelectSheetContext);
  const listRef = React.useRef<HTMLDivElement>(null);
  // The option list is the popup's one scroller, so it states its own edge
  // fade through the ref its keyboard search already holds.
  useScrollEdgeFade(listRef);
  const searchRef = React.useRef<HTMLInputElement>(null);
  // The phone sheet scrolls its own body, so only the desktop popup gives the
  // option list a viewport of its own.
  const sheeted = Boolean(sheet?.smallScreen && sheet?.title);
  const query = sheet ? foldSearch(sheet.query.trim()) : "";
  const { options, count, visibleCount } = React.useMemo(
    () => filterOptions(children, query),
    [children, query],
  );
  const list = (
    <>
      {count > 8 && (
        <div className="ui-select-search">
          <Input
            ref={searchRef}
            type="search"
            aria-label="Search options"
            placeholder="Search options"
            value={sheet?.query ?? ""}
            onChange={(event) => sheet?.setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" || event.key === "Tab") return;
              event.stopPropagation();
              if (event.key === "ArrowDown" || event.key === "Enter") {
                event.preventDefault();
                const list = listRef.current;
                const first = list?.querySelector<HTMLElement>(
                  '[role="option"]:not([aria-disabled="true"])',
                );
                if (event.key === "Enter") first?.click();
                else if (list && first) {
                  // While the popup is still opening, Base UI takes a
                  // programmatic item focus back to the list container, so
                  // Enter would land on the container and do nothing. Move
                  // through the list's own keyboard navigation instead:
                  // focus the container, then let its ArrowDown step focus
                  // the first item, which sticks.
                  list.focus();
                  list.dispatchEvent(
                    new KeyboardEvent("keydown", {
                      key: "ArrowDown",
                      bubbles: true,
                      cancelable: true,
                    }),
                  );
                }
              }
            }}
          />
        </div>
      )}
      <SelectPrimitive.List
        ref={listRef}
        className={cn(
          "flex flex-col gap-1",
          !sheeted && "ui-popup-scroll scroll-edge-fade-y",
        )}
      >
        {options}
      </SelectPrimitive.List>
      {query && visibleCount === 0 && (
        <p role="status" className="px-3 py-2 text-muted-foreground">
          No matching options.
        </p>
      )}
    </>
  );

  if (sheet?.smallScreen && sheet?.title) {
    return (
      <FieldActionSheet
        open={sheet.open}
        onOpenChange={sheet.onOpenChange}
        title={sheet.title}
        keepMounted={sheet.keepMounted}
        forceOverlay={sheet.forceOverlay}
        selectedLabel={sheet.selectedLabel}
        returnFocusRef={sheet.triggerRef}
        initialFocus={() => {
          // A long list opens on its search field, ready to type on; a short
          // one lands on its selected or first option so the soft keyboard
          // stays down and the list is one tap away.
          if (count > 8 && searchRef.current) return searchRef.current;
          return (
            listRef.current?.querySelector<HTMLElement>(
              '[role="option"][aria-selected="true"]',
            ) ??
            listRef.current?.querySelector<HTMLElement>(
              '[role="option"]:not([aria-disabled="true"])',
            ) ??
            true
          );
        }}
      >
        <SelectPrimitive.Positioner
          side="bottom"
          sideOffset={0}
          align="start"
          alignOffset={0}
          alignItemWithTrigger={false}
          className="!static !inset-auto !transform-none !z-auto !w-full !max-h-none"
        >
          <SelectPrimitive.Popup
            data-slot="select-content"
            className={cn(
              "max-h-none w-full min-w-0 overflow-visible rounded-none border-0 bg-transparent p-0 text-popover-foreground shadow-none ring-0 outline-none",
              className,
            )}
            {...props}
          >
            {list}
            {footer}
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </FieldActionSheet>
    );
  }

  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        alignItemWithTrigger={alignItemWithTrigger}
        className="isolate z-50"
      >
        <SelectPrimitive.Popup
          data-slot="select-content"
          data-align-trigger={alignItemWithTrigger}
          data-searchable={count > 8 ? "" : undefined}
          className={cn(
            "ui-menu ui-select-menu isolate z-50 flex max-h-(--available-height) origin-(--transform-origin) flex-col overflow-hidden rounded-(--radius-surface) border border-border bg-popover p-(--menu-padding) text-popover-foreground shadow-(--shadow-popover) outline-none",
            className,
          )}
          {...props}
        >
          {list}
          {footer}
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

function SelectItem({
  className,
  children,
  ...props
}: SelectPrimitive.Item.Props) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "ui-menu-item relative flex min-h-(--row-h-menu) w-full cursor-default items-center gap-2 rounded-(--radius-menu-item) py-2 pr-9 pl-3 text-(length:--text-body) outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-highlighted:bg-accent data-highlighted:text-accent-foreground data-selected:font-medium data-disabled:pointer-events-none data-disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-(--icon-size) *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemText className="ui-select-item-text">
        {children}
      </SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator
        render={
          <span className="pointer-events-none absolute right-3 flex size-(--icon-size) items-center justify-center text-primary" />
        }
      >
        <Check className="pointer-events-none" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

export { Select, SelectContent, SelectItem, SelectTrigger, SelectValue };
