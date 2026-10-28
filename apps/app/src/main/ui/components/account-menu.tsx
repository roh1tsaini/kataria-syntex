import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Menu } from "@base-ui/react/menu";
import {
  Check,
  ChevronUp,
  LogOut,
  MonitorSmartphone,
  Settings,
} from "lucide-react";
import { friendlyError, toastError, useAuth } from "@kataria-syntex/app-core";
import { Button } from "@/ui/components/ui/button";
import { THEME_OPTIONS } from "@/ui/components/ui/theme-select";
import { noDragStyle } from "@/ui/components/title-bar";
import { useTheme } from "@/ui/hooks/use-theme";
import { useOpenSettings } from "@/ui/hooks/use-settings-navigation";
import { cn } from "@/ui/lib/cn";

const itemClass = "account-menu-item";

export function AccountMenu({
  compact = false,
  side = "top",
  align = "start",
  onNavigate,
}: {
  compact?: boolean;
  side?: "top" | "bottom";
  align?: "start" | "end";
  onNavigate?: () => void;
}) {
  const user = useAuth((state) => state.user);
  const logout = useAuth((state) => state.logout);
  const navigate = useNavigate();
  const openSettings = useOpenSettings();
  const { preference, setTheme } = useTheme();
  const [busy, setBusy] = useState(false);
  const [openingSettings, setOpeningSettings] = useState(false);

  async function signOut() {
    setBusy(true);
    try {
      await logout();
      onNavigate?.();
      navigate("/auth", { replace: true });
    } catch (error) {
      toastError("Could not log out", friendlyError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Menu.Root onOpenChange={(open) => open && setOpeningSettings(false)}>
      <Menu.Trigger
        data-account-menu-trigger
        render={
          <Button
            variant="ghost"
            aria-label={`Account menu for ${user?.name ?? "your account"}`}
            title={compact ? "Account menu" : undefined}
            className={cn(
              "account-trigger",
              compact && "account-trigger-compact",
            )}
          />
        }
      >
        <span className="account-avatar">
          {user?.name.trim().slice(0, 1).toUpperCase() || "K"}
        </span>
        {!compact && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                {user?.name ?? "Account"}
              </span>
              <span className="block truncate text-xs font-normal text-muted-foreground">
                {user?.email ?? user?.phone}
              </span>
            </span>
            <ChevronUp
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
          </>
        )}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner
          side={side}
          align={align}
          sideOffset={8}
          collisionPadding={12}
          className="z-50"
        >
          <Menu.Popup
            style={noDragStyle}
            finalFocus={openingSettings ? false : true}
            className="account-popup"
          >
            <div className="px-2 py-3">
              <p className="truncate text-sm font-medium">{user?.name}</p>
              <p className="mt-1 truncate text-xs text-muted-foreground">
                {user?.email ?? user?.phone}
              </p>
            </div>
            <Menu.Separator className="my-1 border-t border-border" />
            <Menu.Item
              className={itemClass}
              onClick={() => {
                setOpeningSettings(true);
                onNavigate?.();
                openSettings();
              }}
            >
              <Settings className="size-4" aria-hidden />
              Settings
            </Menu.Item>
            <Menu.Item
              className={itemClass}
              onClick={() => {
                onNavigate?.();
                navigate("/devices");
              }}
            >
              <MonitorSmartphone className="size-4" aria-hidden />
              Connected devices
            </Menu.Item>
            <Menu.Separator className="my-1 border-t border-border" />
            <Menu.Group>
              <Menu.GroupLabel className="px-2 pt-2 pb-1 text-xs text-muted-foreground">
                Color mode
              </Menu.GroupLabel>
              <Menu.RadioGroup
                value={preference}
                onValueChange={(next: unknown) => {
                  if (
                    next === "system" ||
                    next === "light" ||
                    next === "dark"
                  ) {
                    setTheme(next);
                  }
                }}
              >
                {THEME_OPTIONS.map((option) => (
                  <Menu.RadioItem
                    key={option.value}
                    value={option.value}
                    className={itemClass}
                  >
                    <option.icon className="size-4" aria-hidden />
                    <span className="flex-1">{option.label}</span>
                    <Menu.RadioItemIndicator>
                      <Check className="size-4" aria-hidden />
                    </Menu.RadioItemIndicator>
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
            </Menu.Group>
            <Menu.Separator className="my-1 border-t border-border" />
            <Menu.Item
              disabled={busy}
              className={`${itemClass} account-menu-item-destructive`}
              onClick={() => void signOut()}
            >
              <LogOut className="size-4" aria-hidden />
              {busy ? "Logging out…" : "Log out"}
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
