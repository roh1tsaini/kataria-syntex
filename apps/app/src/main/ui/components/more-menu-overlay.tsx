import type { ComponentType, ReactNode, RefObject } from "react";
import { Menu } from "@base-ui/react/menu";
import { FieldActionSheet } from "./ui/action-sheet";
import { Button } from "./ui/button";
import { useDeferredOpen } from "@/ui/hooks/use-deferred-open";
import type { MoreMenuItem } from "./more-menu";

/**
 * The menu or phone choice island behind MoreMenu, loaded on first open so
 * register pages do not carry the overlay until someone opens the menu.
 */
export function MoreMenuOverlay({
  open,
  onOpenChange,
  items,
  label,
  phone,
  anchorRef,
  triggerId,
  popupClassName,
  scrollComponent: Scroll,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: readonly MoreMenuItem[];
  label: string;
  phone: boolean;
  anchorRef: RefObject<HTMLButtonElement | null>;
  triggerId: string;
  popupClassName: string;
  scrollComponent: ComponentType<{ children: ReactNode }>;
}) {
  // The overlay mounts on the first open; the wide menu takes a closed frame
  // so Base UI applies its starting style, while the phone sheet gets the
  // same frame from Dialog.
  const menuOpen = useDeferredOpen(!phone && open);
  if (phone) {
    return (
      <FieldActionSheet open={open} onOpenChange={onOpenChange} title={label}>
        <div className="action-sheet-options">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <Button
                key={item.id}
                type="button"
                variant={item.destructive ? "destructive-outline" : "outline"}
                disabled={item.disabled}
                onClick={() => {
                  if (item.disabled) return;
                  onOpenChange(false);
                  item.onSelect();
                }}
              >
                {Icon && <Icon aria-hidden="true" />}
                {item.label}
              </Button>
            );
          })}
        </div>
      </FieldActionSheet>
    );
  }
  return (
    <Menu.Root
      open={menuOpen}
      onOpenChange={onOpenChange}
      triggerId={triggerId}
    >
      <Menu.Portal>
        <Menu.Positioner
          anchor={anchorRef}
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="isolate z-(--z-popover)"
        >
          <Menu.Popup
            aria-label={label}
            data-slot="menu-content"
            className={popupClassName}
          >
            <Scroll>
              {items.map((item) => {
                const Icon = item.icon;
                return (
                  <Menu.Item
                    key={item.id}
                    disabled={item.disabled}
                    className="ui-menu-item flex min-h-(--row-h-menu) w-full items-center gap-2 rounded-(--radius-menu-item) px-3 py-2 text-(length:--text-body) outline-none data-disabled:opacity-45 data-highlighted:bg-accent data-highlighted:text-accent-foreground data-[destructive]:text-destructive [&_svg]:size-(--icon-size)"
                    data-destructive={item.destructive || undefined}
                    onClick={() => {
                      if (item.disabled) return;
                      onOpenChange(false);
                      item.onSelect();
                    }}
                  >
                    {Icon && <Icon aria-hidden="true" />}
                    {item.label}
                  </Menu.Item>
                );
              })}
            </Scroll>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
