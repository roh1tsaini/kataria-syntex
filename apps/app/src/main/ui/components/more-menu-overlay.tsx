import { Fragment } from "react";
import type { ComponentType, ReactNode, RefObject } from "react";
import { FieldActionSheet } from "./ui/action-sheet";
import { Button } from "./ui/button";
import { LazyOverlayError } from "./ui/lazy-overlay-error";
import { useDeferredOpen } from "@/ui/hooks/use-deferred-open";
import { phoneLayoutNow } from "@/ui/hooks/use-form-factor";
import {
  loadBaseUiMenu,
  useBaseUiMenu,
  type BaseUiMenuModule,
} from "@/ui/lib/lazy-menu";
import type { MoreMenuItem } from "./more-menu";

// The wide menu chunk warms when this overlay chunk is preloaded on a wide
// layout; a phone never requests it because its branch renders the sheet.
if (typeof window !== "undefined" && !phoneLayoutNow()) {
  void loadBaseUiMenu().catch(() => {});
}

/**
 * The wide anchored menu. It mounts only after the Menu chunk lands, so the
 * `useDeferredOpen` closed frame runs on mount and Base UI still plays the
 * enter transition for a menu opened by the first trigger press.
 */
function WideMoreMenuOverlay({
  menu,
  open,
  onOpenChange,
  items,
  label,
  anchorRef,
  triggerId,
  popupClassName,
  scrollComponent: Scroll,
}: {
  menu: BaseUiMenuModule["Menu"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: readonly MoreMenuItem[];
  label: string;
  anchorRef: RefObject<HTMLButtonElement | null>;
  triggerId: string;
  popupClassName: string;
  scrollComponent: ComponentType<{ children: ReactNode }>;
}) {
  const menuOpen = useDeferredOpen(open);
  return (
    <menu.Root
      open={menuOpen}
      onOpenChange={onOpenChange}
      triggerId={triggerId}
    >
      <menu.Portal>
        <menu.Positioner
          anchor={anchorRef}
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="isolate z-(--z-popover)"
        >
          <menu.Popup
            aria-label={label}
            data-slot="menu-content"
            className={popupClassName}
          >
            <Scroll>
              {items.map((item, index) => {
                const Icon = item.icon;
                return (
                  <Fragment key={item.id}>
                    {index > 0 &&
                      item.destructive &&
                      !items[index - 1].destructive && (
                        <menu.Separator className="ui-menu-divider" />
                      )}
                    <menu.Item
                      disabled={item.disabled}
                      className="register-menu-item ui-menu-item"
                      data-destructive={item.destructive || undefined}
                      onClick={() => {
                        if (item.disabled) return;
                        onOpenChange(false);
                        item.onSelect();
                      }}
                    >
                      {Icon && <Icon aria-hidden="true" />}
                      {item.label}
                    </menu.Item>
                  </Fragment>
                );
              })}
            </Scroll>
          </menu.Popup>
        </menu.Positioner>
      </menu.Portal>
    </menu.Root>
  );
}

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
  const { module: menuModule, failed, load } = useBaseUiMenu(!phone);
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
  if (!menuModule) {
    return failed ? (
      <LazyOverlayError
        open={open}
        onOpenChange={onOpenChange}
        title={label}
        onRetry={load}
      />
    ) : null;
  }
  return (
    <WideMoreMenuOverlay
      menu={menuModule.Menu}
      open={open}
      onOpenChange={onOpenChange}
      items={items}
      label={label}
      anchorRef={anchorRef}
      triggerId={triggerId}
      popupClassName={popupClassName}
      scrollComponent={Scroll}
    />
  );
}
