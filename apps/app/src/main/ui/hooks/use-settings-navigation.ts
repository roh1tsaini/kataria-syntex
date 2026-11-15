import { createContext, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { blockWorkNavigation } from "@/ui/lib/save-guard";

/** The workspace retained behind a wide Settings window. */
export const SettingsReturnContext = createContext("/");

/**
 * Opens the Settings shell page. Blocked while a pending or uncertain save
 * holds the page (the save must stay reachable).
 */
export function useOpenSettings() {
  const navigate = useNavigate();
  return useCallback(() => {
    if (blockWorkNavigation()) return;
    navigate("/settings");
  }, [navigate]);
}
