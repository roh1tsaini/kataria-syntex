import type { RefObject } from "react";
import { Menu } from "@base-ui/react/menu";
import {
  cancelRouteDataPrefetch,
  prefetchRoute,
  prefetchRouteDataSoon,
} from "@/ui/App";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { sectionsFor } from "./nav-config";
import { WhatsAppIcon } from "./whatsapp-host";

/**
 * The "+" new-tab menu, loaded on first open so the signed-in shell does not
 * carry the Base UI Menu overlay until someone adds a tab.
 */
export function WorkTabMenu({
  open,
  onOpenChange,
  anchorRef,
  triggerId,
  supportsWhatsApp,
  onOpenTab,
  onOpenWhatsApp,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLButtonElement | null>;
  triggerId: string;
  supportsWhatsApp: boolean;
  onOpenTab: (path: string) => void;
  onOpenWhatsApp: () => void;
}) {
  const user = useAuth((state) => state.user);
  return (
    <Menu.Root open={open} onOpenChange={onOpenChange} triggerId={triggerId}>
      <Menu.Portal>
        <Menu.Positioner
          anchor={anchorRef}
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="isolate z-50"
        >
          <Menu.Popup
            aria-label="New work tab pages"
            data-slot="menu-content"
            className="ui-menu work-tab-menu z-50 max-h-(--available-height) origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-(--radius-surface) border border-border bg-popover p-(--menu-padding) text-popover-foreground outline-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {sectionsFor(user, { downloads: true }).map((section) => {
              return (
                <Menu.Group key={section.title}>
                  <Menu.GroupLabel className="px-3 py-2 text-(length:--text-meta) font-medium text-muted-foreground">
                    {section.title}
                  </Menu.GroupLabel>
                  {section.items.map((item) => (
                    <Menu.Item
                      key={item.to}
                      className="ui-menu-item flex min-h-(--row-h-menu) w-full items-center gap-2 rounded-(--radius-menu-item) px-3 py-2 text-(length:--text-sm) outline-none data-highlighted:bg-(--quiet-hover) data-highlighted:text-foreground [&_svg]:size-(--icon-size)"
                      onMouseEnter={() => {
                        prefetchRoute(item.to);
                        prefetchRouteDataSoon(item.to);
                      }}
                      onMouseLeave={() => cancelRouteDataPrefetch(item.to)}
                      onFocus={() => {
                        prefetchRoute(item.to);
                        prefetchRouteDataSoon(item.to);
                      }}
                      onBlur={() => cancelRouteDataPrefetch(item.to)}
                      onClick={() => {
                        onOpenChange(false);
                        onOpenTab(item.to);
                      }}
                    >
                      <item.icon aria-hidden="true" />
                      {item.label}
                    </Menu.Item>
                  ))}
                </Menu.Group>
              );
            })}
            {supportsWhatsApp && (
              <Menu.Group>
                <Menu.GroupLabel className="px-3 py-2 text-(length:--text-meta) font-medium text-muted-foreground">
                  Desktop
                </Menu.GroupLabel>
                <Menu.Item
                  className="ui-menu-item flex min-h-(--row-h-menu) w-full items-center gap-2 rounded-(--radius-menu-item) px-3 py-2 text-(length:--text-sm) outline-none data-highlighted:bg-(--quiet-hover) data-highlighted:text-foreground [&_svg]:size-(--icon-size)"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenWhatsApp();
                  }}
                >
                  <WhatsAppIcon aria-hidden="true" />
                  WhatsApp
                </Menu.Item>
              </Menu.Group>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
