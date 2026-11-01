import * as React from "react";
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { cn } from "@/ui/lib/cn";
import { ChevronDownIcon, CheckIcon, ChevronUpIcon } from "lucide-react";
import {
  FieldActionSheet,
  useSmallScreen,
} from "@/ui/components/ui/action-sheet";

type SelectProps<Value, Multiple extends boolean | undefined> = Omit<
  SelectPrimitive.Root.Props<Value, Multiple>,
  "onOpenChange"
> & {
  onOpenChange?: (open: boolean) => void;
  sheetTitle?: string;
};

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
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  modal = true,
  ...props
}: SelectProps<Value, Multiple>) {
  const smallScreen = useSmallScreen();
  const [internalOpen, setInternalOpen] = React.useState(defaultOpen);
  const open = openProp ?? internalOpen;
  const selectedLabel = selectedOptionLabel(
    props.items,
    props.value ?? props.defaultValue,
  );
  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (openProp === undefined) setInternalOpen(nextOpen);
      onOpenChange?.(nextOpen);
    },
    [onOpenChange, openProp],
  );

  return (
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
        open={open}
        onOpenChange={handleOpenChange}
        modal={smallScreen && sheetTitle ? false : modal}
      />
    </SelectSheetContext.Provider>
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
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      data-layout={layout}
      className={cn(
        "ui-select-trigger flex items-center justify-between gap-2 rounded-(--radius-control) border border-input bg-card px-3 py-1 text-sm text-foreground transition-colors outline-none select-none hover:bg-(--surface-hover) focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 data-placeholder:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        size === "icon" &&
          "size-(--control-h) justify-center rounded-(--radius-full) p-0 [&>svg:last-of-type]:hidden",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon
        render={<ChevronDownIcon className="text-muted-foreground size-4" />}
      />
    </SelectPrimitive.Trigger>
  );
}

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
}: SelectPrimitive.Popup.Props &
  Pick<
    SelectPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset" | "alignItemWithTrigger"
  > & { footer?: React.ReactNode }) {
  const sheet = React.useContext(SelectSheetContext);
  const listRef = React.useRef<HTMLDivElement>(null);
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
