import { create } from "zustand";

/** Wide sidebar choice; null follows the viewport default. */
type SidebarPreference = "open" | "closed" | null;
const SIDEBAR_KEY = "threads-sidebar.v1";

function readSidebar(): SidebarPreference {
  try {
    const value = localStorage.getItem(SIDEBAR_KEY);
    return value === "open" || value === "closed" ? value : null;
  } catch {
    return null;
  }
}

export const useShell = create<{
  sidebar: SidebarPreference;
  toggleSidebar: (open: boolean) => void;
}>()((set) => ({
  sidebar: readSidebar(),
  toggleSidebar: (open) => {
    const sidebar = open ? "closed" : "open";
    set({ sidebar });
    try {
      localStorage.setItem(SIDEBAR_KEY, sidebar);
    } catch {
      // The choice still applies for this session if storage is unavailable.
    }
  },
}));
