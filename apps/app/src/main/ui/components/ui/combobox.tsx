import * as React from "react";
import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import { cn } from "@/ui/lib/cn";
import {
  joinGlide,
  keyboardPastViewport,
  restingRect,
  subscribeKeyboardInsetState,
} from "@/ui/lib/keyboard-inset";

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import { ChevronDown, Check } from "lucide-react";
import "./primitives.css";

const Combobox = ComboboxPrimitive.Root;

function ComboboxTrigger({
  className,
  children,
  ...props
}: ComboboxPrimitive.Trigger.Props) {
  return (
    <ComboboxPrimitive.Trigger
      data-slot="combobox-trigger"
      className={cn(
        "[&_svg:not([class*='size-'])]:size-(--icon-size)",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDown className="ui-trigger-chevron pointer-events-none size-(--icon-size) text-muted-foreground" />
    </ComboboxPrimitive.Trigger>
  );
}

function ComboboxInput({
  className,
  children,
  disabled = false,
  anchorRef,
  triggerLabel = "Show options",
  ...props
}: ComboboxPrimitive.Input.Props & {
  anchorRef?: React.Ref<HTMLDivElement>;
  triggerLabel?: string;
}) {
  return (
    <InputGroup ref={anchorRef} className={cn("w-auto", className)}>
      <ComboboxPrimitive.Input
        render={<InputGroupInput disabled={disabled} />}
        {...props}
      />
      <InputGroupAddon align="inline-end" className="pr-1">
        <InputGroupButton
          size="icon-xs"
          variant="ghost"
          render={<ComboboxTrigger />}
          data-slot="input-group-button"
          className="data-pressed:bg-transparent"
          disabled={disabled}
          aria-label={triggerLabel}
        />
      </InputGroupAddon>
      {children}
    </InputGroup>
  );
}

/** The gap a list keeps from the window's edges. */
const LIST_EDGE_GAP = 5;

function ComboboxContent({
  className,
  side = "bottom",
  sideOffset = 6,
  align = "start",
  alignOffset = 0,
  anchor,
  ...props
}: ComboboxPrimitive.Popup.Props &
  Pick<
    ComboboxPrimitive.Positioner.Props,
    "side" | "align" | "sideOffset" | "alignOffset"
  > & { anchor: React.RefObject<HTMLElement | null> }) {
  const covered = React.useSyncExternalStore(
    subscribeKeyboardInsetState,
    keyboardPastViewport,
  );
  // The place the field rests, not the place it passes while the page glides.
  const restingAnchor = React.useCallback(() => {
    const field = anchor.current;
    return field
      ? {
          contextElement: field,
          getBoundingClientRect: () => restingRect(field),
        }
      : null;
  }, [anchor]);
  return (
    <ComboboxPrimitive.Portal>
      <ComboboxPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        anchor={restingAnchor}
        collisionPadding={{
          top: LIST_EDGE_GAP,
          right: LIST_EDGE_GAP,
          bottom: LIST_EDGE_GAP + covered,
          left: LIST_EDGE_GAP,
        }}
        className="isolate z-(--z-popover)"
      >
        <ComboboxPrimitive.Popup
          ref={joinGlide}
          data-slot="combobox-content"
          className={cn(
            "ui-menu group/combobox-content relative isolate z-(--z-popover) max-h-(--available-height) w-(--anchor-width) origin-(--transform-origin) overflow-hidden rounded-(--radius-surface) border border-border bg-popover p-(--menu-padding) text-popover-foreground outline-none",
            className,
          )}
          {...props}
        />
      </ComboboxPrimitive.Positioner>
    </ComboboxPrimitive.Portal>
  );
}

function ComboboxList({ className, ...props }: ComboboxPrimitive.List.Props) {
  return (
    <ComboboxPrimitive.List
      data-slot="combobox-list"
      className={cn(
        "flex max-h-[min(20rem,calc(var(--available-height)-1rem))] flex-col gap-1 overflow-x-hidden overflow-y-auto overscroll-contain scroll-py-1 data-empty:p-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
      {...props}
    />
  );
}

function ComboboxItem({
  className,
  children,
  ...props
}: ComboboxPrimitive.Item.Props) {
  return (
    <ComboboxPrimitive.Item
      data-slot="combobox-item"
      className={cn(
        "ui-menu-item relative flex min-h-(--row-h-menu) w-full cursor-default items-center gap-2 rounded-(--radius-menu-item) py-2 pr-9 pl-3 text-(length:--text-body) outline-hidden select-none focus:bg-(--quiet-hover) focus:text-foreground data-highlighted:bg-(--quiet-hover) data-highlighted:text-foreground data-disabled:pointer-events-none data-disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-(--icon-size)",
        className,
      )}
      {...props}
    >
      {children}
      <ComboboxPrimitive.ItemIndicator
        render={
          <span className="pointer-events-none absolute right-3 flex size-(--icon-size) items-center justify-center text-primary" />
        }
      >
        <Check className="pointer-events-none" />
      </ComboboxPrimitive.ItemIndicator>
    </ComboboxPrimitive.Item>
  );
}

function ComboboxGroup({ className, ...props }: ComboboxPrimitive.Group.Props) {
  return (
    <ComboboxPrimitive.Group
      data-slot="combobox-group"
      className={cn("flex flex-col gap-1", className)}
      {...props}
    />
  );
}

function ComboboxLabel({
  className,
  ...props
}: ComboboxPrimitive.GroupLabel.Props) {
  return (
    <ComboboxPrimitive.GroupLabel
      data-slot="combobox-label"
      className={cn(
        "px-3 py-1.5 text-(length:--text-meta) font-medium text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

function ComboboxCollection({ ...props }: ComboboxPrimitive.Collection.Props) {
  return (
    <ComboboxPrimitive.Collection data-slot="combobox-collection" {...props} />
  );
}

function ComboboxEmpty({ className, ...props }: ComboboxPrimitive.Empty.Props) {
  return (
    <ComboboxPrimitive.Empty
      data-slot="combobox-empty"
      className={cn(
        "hidden w-full justify-center py-2 text-center text-(length:--text-body) text-muted-foreground group-data-empty/combobox-content:flex",
        className,
      )}
      {...props}
    />
  );
}

function useComboboxAnchor() {
  return React.useRef<HTMLDivElement | null>(null);
}

export {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxGroup,
  ComboboxLabel,
  ComboboxCollection,
  ComboboxEmpty,
  useComboboxAnchor,
};
