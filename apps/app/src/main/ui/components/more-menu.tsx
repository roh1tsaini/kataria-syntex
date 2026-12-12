import { useRef, useState } from "react";
import { useScrollEdgeFade } from "@/ui/lib/scroll-edge-fades";
import { Menu } from "@base-ui/react/menu";
import { Ellipsis, type LucideIcon } from "lucide-react";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { Button } from "./ui/button";
import { FieldActionSheet } from "./ui/action-sheet";

export type MoreMenuItem = {
  id: string;
  label: string;
  onSelect: () => void;
  /** The same mark the register uses for this action. */
  icon?: LucideIcon;
  destructive?: boolean;
  disabled?: boolean;
};

/**
 * Rare record actions behind one "More" button: an anchored menu on wide
 * layouts and a floating choice island on phone. Renders nothing when there
 * is nothing to offer.
 */
export function MoreMenu({
  items,
  label = "More actions",
  disabled = false,
}: {
  items: readonly MoreMenuItem[];
  label?: string;
  disabled?: boolean;
}) {
  const phone = useFormFactor();
  const [open, setOpen] = useState(false);
  // The menu rows scroll inside the popup, so that viewport states its own
  // edge fade while the popup keeps its own fill and blur crisp.
  const rowsRef = useRef<HTMLDivElement>(null);
  useScrollEdgeFade(rowsRef);
  if (!items.length) return null;
  const trigger = (
    <Button
      type="button"
      variant="outline"
      size="icon"
      shape="circle"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={phone ? () => setOpen(true) : undefined}
    >
      <Ellipsis aria-hidden />
    </Button>
  );
  if (phone)
    return (
      <>
        {trigger}
        <FieldActionSheet open={open} onOpenChange={setOpen} title={label}>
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
                    setOpen(false);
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
      </>
    );
  return (
    <Menu.Root open={open} onOpenChange={setOpen}>
      <Menu.Trigger render={trigger} />
      <Menu.Portal>
        <Menu.Positioner
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="isolate z-50"
        >
          <Menu.Popup
            aria-label={label}
            data-slot="menu-content"
            className="ui-menu z-50 flex max-h-(--available-height) min-w-48 flex-col overflow-hidden rounded-(--radius-surface) border border-border bg-popover p-(--menu-padding) text-popover-foreground shadow-(--shadow-popover) outline-none"
          >
            <div ref={rowsRef} className="ui-popup-scroll scroll-edge-fade-y">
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
                      item.onSelect();
                    }}
                  >
                    {Icon && <Icon aria-hidden="true" />}
                    {item.label}
                  </Menu.Item>
                );
              })}
            </div>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
