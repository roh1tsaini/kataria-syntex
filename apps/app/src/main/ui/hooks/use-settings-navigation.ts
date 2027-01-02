import { createContext, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { hasWorkTabs } from "@/store/work-tabs";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { blockWorkNavigation } from "@/ui/lib/save-guard";

/** The workspace retained behind a wide Settings window. */
export const SettingsReturnContext = createContext("/");

/** What had the focus when a shortcut opened Settings: by the time the window
 *  is drawn, the page under it is inert and has already let it go. */
let opener: HTMLElement | null = null;
export function takeSettingsOpener(): HTMLElement | null {
  const active = opener ?? document.activeElement;
  opener = null;
  return active instanceof HTMLElement && active !== document.body
    ? active
    : null;
}

/**
 * Opens the Settings shell page. A pending or uncertain save still owns the
 * page, and phone layouts cannot leave an open task because they have no
 * work tabs to return to. On tabbed layouts Settings opens over the retained
 * tabs, so another tab's task stays reachable behind it.
 */
export function useOpenSettings() {
  const navigate = useNavigate();
  const phone = useFormFactor();
  return useCallback(() => {
    const allowTabbedTask = !phone && hasWorkTabs();
    if (
      blockWorkNavigation(
        allowTabbedTask ? { allowTabbedTask: true } : undefined,
      )
    )
      return;
    const active = document.activeElement;
    opener = active instanceof HTMLElement ? active : null;
    navigate("/settings");
  }, [navigate, phone]);
}
