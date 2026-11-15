import * as React from "react";
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { cn } from "@/ui/lib/cn";
import { ChevronDownIcon, CheckIcon, ChevronUpIcon } from "lucide-react";
import {
  FieldActionSheet,
  useSmallScreen,
} from "@/ui/components/ui/action-sheet";
import {
  useChoiceBinding,
  type ChoiceOption,
} from "@/ui/components/choice-page";
import "./primitives.css";

type SelectProps<Value, Multiple extends boolean | undefined> = Omit<
  SelectPrimitive.Root.Props<Value, Multiple>,
  "onOpenChange"
> & {
  onOpenChange?: (open: boolean) => void;
  sheetTitle?: string;
  /**
   * "auto" (default): more than four choices open the dedicated selection
   * page. "popup": keep the normal attached popup/phone sheet even with
   * more than four choices. Date-range presets use this exception; no
   * label or string heuristic is applied.
   */
  presentation?: "auto" | "popup";
};

/**
 * A select with more than four selectable items is a dedicated selection
 * page (phone and wide), not a dropdown or sheet. The element tree stays
 * the single source of the option list: callers render the same
 * `SelectContent`/`SelectItem` elements either way; in long mode they are
 * walked instead of mounted and open the page through the choice host.
 * Four or fewer short options keep the attached popup/sheet. Date-range
 * presets opt out with `presentation="popup"` and stay field controls.
 */

type SelectLongContextValue = {
  /** Element that activated the page, used to restore focus on close. */
  triggerRef: React.RefObject<HTMLElement | null>;
};

const SelectLongContext = React.createContext<SelectLongContextValue | null>(
  null,
);

type Extracted = {
  options: ChoiceOption[];
  footer: React.ReactNode;
};

function nodeText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean")
    return "";
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join(" ");
  if (React.isValidElement(node)) {
    const props = node.props as { children?: React.ReactNode };
    return nodeText(props?.children);
  }
  return "";
}

/** Collect the selectable rows and, at the same time, the sheet footer. */
function extractRows(children: React.ReactNode): Extracted {
  const options: ChoiceOption[] = [];
  let footer: React.ReactNode;

  const walk = (node: React.ReactNode) => {
    React.Children.forEach(node, (child) => {
      if (!React.isValidElement(child)) return;
      const type = child.type as unknown;
      if (type === SelectItem) {
        const props = child.props as SelectPrimitive.Item.Props;
        const value = props.value as unknown;
        if (value === undefined || value === null) return;
        options.push({
          value: String(value),
          label: props.children,
          text: nodeText(props.children).trim(),
          disabled: !!props.disabled,
        });
        return;
      }
      if (type === SelectSeparator || type === SelectLabel) return;
      if (type === SelectContent) {
        const props = child.props as SelectContentProps;
        if (props.footer !== undefined) footer = props.footer;
        walk(props.children);
        return;
      }
      const props = child.props as { children?: React.ReactNode };
      if (props && "children" in props) walk(props.children);
    });
  };

  walk(children);
  return { options, footer };
}

type SelectSheetContextValue = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  smallScreen: boolean;
  title?: string;
  selectedLabel?: string;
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
  presentation = "auto",
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  modal = true,
  ...props
}: SelectProps<Value, Multiple>) {
  const smallScreen = useSmallScreen();
  const [internalOpen, setInternalOpen] = React.useState(defaultOpen);
  // One stable identity per component instance, so several selects each
  // know whether their own selection page is the open one.
  const owner = React.useRef<object>({}).current;
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const binding = useChoiceBinding(owner);
  const extracted = extractRows(props.children);
  const longChoice =
    binding.hasScope && presentation === "auto" && extracted.options.length > 4;
  const open = binding.isOpen || (openProp ?? internalOpen);
  const selectedLabel = selectedOptionLabel(
    props.items,
    props.value ?? props.defaultValue,
  );

  const handleOpenChange = (
    nextOpen: boolean,
    details?: SelectPrimitive.Root.OpenChangeEventDetails,
  ) => {
    if (!nextOpen && details?.reason === "escape-key")
      details.event.preventDefault();
    if (longChoice) {
      if (nextOpen) {
        binding.openChoice({
          kind: "select",
          owner,
          trigger:
            details?.trigger instanceof HTMLElement
              ? details.trigger
              : triggerRef.current,
          title: sheetTitle ?? "Choose",
          options: extracted.options,
          footer: extracted.footer,
          selectedValue:
            props.value === undefined || props.value === null
              ? null
              : String(props.value),
          onSelect: (value, event) => {
            // Base UI keeps the value in the caller; we hand it back as if
            // the item itself had been pressed, after the page closes.
            const eventDetails = {
              reason: "item-press",
              event: event ?? new MouseEvent("click"),
              cancel: () => undefined,
              allowPropagation: () => undefined,
              isCanceled: false,
              isPropagationAllowed: true,
              trigger: triggerRef.current ?? undefined,
            } as SelectPrimitive.Root.ChangeEventDetails;
            const invoke = props.onValueChange as
              | ((
                  value: string,
                  details: SelectPrimitive.Root.ChangeEventDetails,
                ) => void)
              | undefined;
            invoke?.(value, eventDetails);
          },
          onClosed: () => onOpenChange?.(false),
        });
        onOpenChange?.(true);
        return;
      }
      binding.closeChoice();
      onOpenChange?.(false);
      return;
    }
    if (openProp === undefined) setInternalOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };

  return (
    <SelectLongContext.Provider value={longChoice ? { triggerRef } : null}>
      <SelectSheetContext.Provider
        value={{
          open,
          onOpenChange: handleOpenChange,
          smallScreen,
          title: sheetTitle,
          selectedLabel,
        }}
      >
        <SelectPrimitive.Root
          {...props}
          open={longChoice ? binding.isOpen : open}
          onOpenChange={handleOpenChange}
          modal={longChoice ? false : smallScreen && sheetTitle ? false : modal}
        />
      </SelectSheetContext.Provider>
    </SelectLongContext.Provider>
  );
}

function SelectGroup({ className, ...props }: SelectPrimitive.Group.Props) {
  return (
    <SelectPrimitive.Group
      data-slot="select-group"
      className={cn("scroll-my-1 p-1", className)}
      {...props}
    />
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

function SelectTrigger({
  className,
  size = "default",
  layout = "content",
  children,
  ...props
}: SelectPrimitive.Trigger.Props & {
  size?: "sm" | "default" | "icon";
  layout?: "content" | "field";
}) {
  // Long-choice triggers record the activating element so the page can
  // return focus to it when it closes.
  const long = React.useContext(SelectLongContext);
  const capture = long
    ? {
        onPointerDownCapture: (event: React.PointerEvent<HTMLElement>) => {
          if (event.currentTarget instanceof HTMLElement)
            long.triggerRef.current = event.currentTarget;
        },
        onKeyDownCapture: (event: React.KeyboardEvent<HTMLElement>) => {
          if (event.currentTarget instanceof HTMLElement)
            long.triggerRef.current = event.currentTarget;
        },
      }
    : null;
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      data-layout={layout}
      className={cn(
        "ui-select-trigger flex items-center justify-between gap-2 rounded-(--radius-control) border border-input bg-card px-3 py-1 text-sm text-foreground outline-none select-none hover:bg-(--surface-hover) focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:pointer-events-none disabled:opacity-45 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 data-placeholder:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        size === "icon" &&
          "size-(--control-h) justify-center rounded-(--radius-full) p-0 [&>svg:last-of-type]:hidden",
        className,
      )}
      {...props}
      {...capture}
    >
      {children}
      <SelectPrimitive.Icon
        render={<ChevronDownIcon className="text-muted-foreground size-4" />}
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
  const long = React.useContext(SelectLongContext);
  const sheet = React.useContext(SelectSheetContext);
  const listRef = React.useRef<HTMLDivElement>(null);
  // Long choices open a dedicated page instead of a popup or sheet; the
  // elements are walked at the root, so nothing renders here.
  if (long) return null;
  const list = (
    <>
      <SelectScrollUpButton />
      <SelectPrimitive.List ref={listRef} className="flex flex-col gap-0.5">
        {children}
      </SelectPrimitive.List>
      <SelectScrollDownButton />
    </>
  );

  if (sheet?.smallScreen && sheet?.title) {
    return (
      <FieldActionSheet
        open={sheet.open}
        onOpenChange={sheet.onOpenChange}
        title={sheet.title}
        selectedLabel={sheet.selectedLabel}
        initialFocus={() =>
          listRef.current?.querySelector<HTMLElement>(
            '[role="option"][aria-selected="true"]',
          ) ??
          listRef.current?.querySelector<HTMLElement>(
            '[role="option"]:not([aria-disabled="true"])',
          ) ??
          true
        }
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
          className={cn(
            "ui-menu isolate z-50 max-h-(--available-height) w-(--anchor-width) min-w-40 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-(--radius-surface) border border-border bg-popover p-1.5 text-popover-foreground shadow-(--shadow-float) outline-none",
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

function SelectLabel({
  className,
  ...props
}: SelectPrimitive.GroupLabel.Props) {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-label"
      className={cn("px-1.5 py-1 text-xs text-muted-foreground", className)}
      {...props}
    />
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
        "ui-menu-item relative flex min-h-(--row-h-menu) w-full cursor-default items-center gap-2 rounded-(--radius-menu-item) py-2 pr-9 pl-3 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-highlighted:bg-accent data-highlighted:text-accent-foreground data-selected:font-medium data-disabled:pointer-events-none data-disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemText className="ui-select-item-text">
        {children}
      </SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator
        render={
          <span className="pointer-events-none absolute right-2 flex size-4 items-center justify-center" />
        }
      >
        <CheckIcon className="pointer-events-none" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

function SelectSeparator({
  className,
  ...props
}: SelectPrimitive.Separator.Props) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("pointer-events-none -mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  );
}

function SelectScrollUpButton({
  className,
  ...props
}: SelectPrimitive.ScrollUpArrow.Props) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={cn(
        "top-0 z-10 flex w-full cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <ChevronUpIcon />
    </SelectPrimitive.ScrollUpArrow>
  );
}

function SelectScrollDownButton({
  className,
  ...props
}: SelectPrimitive.ScrollDownArrow.Props) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={cn(
        "bottom-0 z-10 flex w-full cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <ChevronDownIcon />
    </SelectPrimitive.ScrollDownArrow>
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};
