import { useRef, type RefObject } from "react";
import { Select as SelectPrimitive } from "@base-ui/react/select";
import {
  FieldActionSheet,
  useSmallScreen,
} from "@/ui/components/ui/action-sheet";
import { SelectItem } from "@/ui/components/ui/select";
import { useTheme } from "@/ui/hooks/use-theme";
import { THEME_OPTIONS } from "./theme-select";

const THEME_ITEMS = THEME_OPTIONS.map(({ value, label }) => ({ value, label }));

/** The appearance menu. Loaded on demand so the select overlay family stays
 *  off guest first paint; `theme-select.tsx` keeps the trigger mounted. */
export function ThemeSelectMenu({
  open,
  onOpenChange,
  anchorRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLButtonElement | null>;
}) {
  const { preference, setTheme } = useTheme();
  const smallScreen = useSmallScreen();
  const listRef = useRef<HTMLDivElement>(null);

  const list = (
    <SelectPrimitive.List
      ref={listRef}
      className={
        smallScreen
          ? "flex flex-col gap-1"
          : "flex flex-col gap-1 ui-popup-scroll"
      }
    >
      {THEME_OPTIONS.map((option) => (
        <SelectItem key={option.value} value={option.value}>
          <option.icon aria-hidden />
          {option.label}
        </SelectItem>
      ))}
    </SelectPrimitive.List>
  );

  return (
    <SelectPrimitive.Root
      items={THEME_ITEMS}
      value={preference}
      open={open}
      modal={!smallScreen}
      onOpenChange={(next, details) => {
        if (!next && details.reason === "escape-key")
          details.event.preventDefault();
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
      onValueChange={(next) => {
        if (next) setTheme(next);
      }}
    >
      {smallScreen ? (
        <FieldActionSheet
          open={open}
          onOpenChange={onOpenChange}
          title="Appearance mode"
          returnFocusRef={anchorRef}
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
            className="!static !inset-auto !transform-none !opacity-100 !z-auto !w-full !max-h-none"
          >
            <SelectPrimitive.Popup
              data-slot="select-content"
              className="max-h-none w-full min-w-0 overflow-visible rounded-none border-0 bg-transparent p-0 text-popover-foreground shadow-none ring-0 outline-none"
            >
              {list}
            </SelectPrimitive.Popup>
          </SelectPrimitive.Positioner>
        </FieldActionSheet>
      ) : (
        <SelectPrimitive.Portal>
          <SelectPrimitive.Positioner
            anchor={anchorRef}
            side="bottom"
            sideOffset={6}
            align="end"
            alignOffset={0}
            alignItemWithTrigger={false}
            className="isolate z-(--z-popover)"
          >
            <SelectPrimitive.Popup
              data-slot="select-content"
              data-align-trigger={false}
              finalFocus={anchorRef}
              className="ui-menu ui-select-menu isolate z-(--z-popover) flex max-h-(--available-height) origin-(--transform-origin) flex-col overflow-hidden rounded-(--radius-surface) border border-border bg-popover p-(--menu-padding) text-popover-foreground outline-none"
            >
              {list}
            </SelectPrimitive.Popup>
          </SelectPrimitive.Positioner>
        </SelectPrimitive.Portal>
      )}
    </SelectPrimitive.Root>
  );
}
