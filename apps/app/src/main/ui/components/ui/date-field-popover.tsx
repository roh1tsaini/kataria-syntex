import { useCallback, type ReactNode, type RefObject } from "react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { useCloseOnChoiceOpen } from "@/ui/lib/choice-open";

/**
 * The wide date picker popover, lazy-loaded so register pages never carry the
 * overlay family until a date field opens. Anchored to the trigger button in
 * `date-field.tsx` so opening never remounts the field.
 */
export function DateFieldPopover({
  open,
  onOpenChange,
  anchorRef,
  triggerId,
  label,
  initialFocus,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLButtonElement | null>;
  triggerId: string;
  label: string;
  initialFocus: () => HTMLElement | null;
  children: ReactNode;
}) {
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  useCloseOnChoiceOpen(close, open);
  return (
    <PopoverPrimitive.Root
      data-slot="popover"
      open={open}
      triggerId={triggerId}
      onOpenChange={(next, details) => {
        if (
          !next &&
          details.reason === "outside-press" &&
          details.event.target instanceof Node &&
          anchorRef.current?.contains(details.event.target)
        ) {
          return;
        }
        onOpenChange(next);
      }}
    >
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          anchor={anchorRef}
          align="start"
          alignOffset={0}
          side="bottom"
          sideOffset={4}
          collisionPadding={12}
          className="isolate z-(--z-popover)"
        >
          <PopoverPrimitive.Popup
            data-slot="popover-content"
            className="ui-popover date-picker-popover z-(--z-popover) flex w-72 origin-(--transform-origin) flex-col gap-(--popover-padding) rounded-(--radius-surface) border border-border bg-popover p-(--popover-padding) text-(length:--text-body) text-popover-foreground outline-hidden [--popover-padding:var(--surface-padding)]"
            initialFocus={initialFocus}
            finalFocus={anchorRef}
          >
            <PopoverPrimitive.Title
              data-slot="popover-title"
              className="sr-only"
            >
              {`Choose ${label.toLowerCase()}`}
            </PopoverPrimitive.Title>
            <div className="ui-popup-scroll">{children}</div>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
