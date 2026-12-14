import * as React from "react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { cn } from "@/ui/lib/cn";
import { useCloseOnChoiceOpen } from "@/ui/lib/choice-open";

function Popover({
  onOpenChange,
  ...props
}: Omit<PopoverPrimitive.Root.Props, "onOpenChange"> & {
  // Base UI passes change details as a second argument; every call site
  // listens for the boolean alone, so the wrapper states that contract
  // instead of casting the real signature away.
  onOpenChange?: (open: boolean) => void;
}) {
  const close = React.useCallback(() => onOpenChange?.(false), [onOpenChange]);
  // Close the current field before moving focus to the page launcher.
  useCloseOnChoiceOpen(close, Boolean(onOpenChange) && props.open !== false);
  return (
    <PopoverPrimitive.Root
      data-slot="popover"
      {...props}
      onOpenChange={(open) => onOpenChange?.(open)}
    />
  );
}

function PopoverTrigger({ ...props }: PopoverPrimitive.Trigger.Props) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

function PopoverContent({
  className,
  align = "center",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  collisionPadding,
  ...props
}: PopoverPrimitive.Popup.Props &
  Pick<
    PopoverPrimitive.Positioner.Props,
    "align" | "alignOffset" | "collisionPadding" | "side" | "sideOffset"
  >) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className="isolate z-(--z-popover)"
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          className={cn(
            "ui-popover z-(--z-popover) flex w-72 origin-(--transform-origin) flex-col gap-(--popover-padding) rounded-(--radius-surface) border border-border bg-popover p-(--popover-padding) text-(length:--text-body) text-popover-foreground shadow-(--shadow-popover) outline-hidden [--popover-padding:var(--surface-padding)]",
            className,
          )}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

function PopoverTitle({ className, ...props }: PopoverPrimitive.Title.Props) {
  return (
    <PopoverPrimitive.Title
      data-slot="popover-title"
      className={cn(
        "font-heading text-(length:--text-body) font-semibold tracking-(--tracking-heading)",
        className,
      )}
      {...props}
    />
  );
}

export { Popover, PopoverContent, PopoverTitle, PopoverTrigger };
