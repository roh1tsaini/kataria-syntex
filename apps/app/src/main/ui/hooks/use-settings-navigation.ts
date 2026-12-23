import { createContext, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { hasWorkTabs } from "@/store/work-tabs";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { blockWorkNavigation } from "@/ui/lib/save-guard";

/** The workspace retained behind a wide Settings window. */
export const SettingsReturnContext = createContext("/");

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
    navigate("/settings");
  }, [navigate, phone]);
}
