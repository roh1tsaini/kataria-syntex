/**
 * Reusable right-click context menu for table rows and cards, built on Base UI
 * ContextMenu so keyboard, Escape and focus restoration match the app menus.
 */
import { Fragment, type ReactElement } from "react";
import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import { Link } from "react-router-dom";
import type { RegisterAction } from "@/ui/components/register-card";

export function LotContextMenu({
  actions,
  children,
}: {
  actions: readonly RegisterAction[];
  children: ReactElement;
}) {
  if (!actions.length) return children;
  return (
    <ContextMenuPrimitive.Root>
      <ContextMenuPrimitive.Trigger render={children} />
      <ContextMenuPrimitive.Portal>
        <ContextMenuPrimitive.Positioner
          collisionPadding={12}
          className="isolate z-(--z-popover)"
        >
          <ContextMenuPrimitive.Popup
            data-slot="menu-content"
            className="register-menu-popover"
          >
            {actions.map((action, index) => {
              const Icon = action.icon;
              const dividerBefore =
                index > 0 &&
                Boolean(action.destructive) &&
                !actions[index - 1].destructive;
              return (
                <Fragment key={action.label}>
                  {dividerBefore && (
                    <ContextMenuPrimitive.Separator className="ui-menu-divider" />
                  )}
                  <ContextMenuPrimitive.Item
                    disabled={action.disabled}
                    data-destructive={action.destructive || undefined}
                    className="register-menu-item ui-menu-item"
                    aria-label={action.name}
                    {...(action.href
                      ? { render: <Link to={action.href} /> }
                      : {})}
                    onClick={() => action.onSelect?.()}
                  >
                    {Icon && <Icon aria-hidden />}
                    <span>{action.label}</span>
                  </ContextMenuPrimitive.Item>
                </Fragment>
              );
            })}
          </ContextMenuPrimitive.Popup>
        </ContextMenuPrimitive.Positioner>
      </ContextMenuPrimitive.Portal>
    </ContextMenuPrimitive.Root>
  );
}
