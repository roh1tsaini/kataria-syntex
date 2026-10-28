import { create } from "zustand";

type SidebarPreference = "expanded" | "rail" | null;
const SIDEBAR_KEY = "ks-sidebar.v1";

function readSidebar(): SidebarPreference {
  try {
    const value = localStorage.getItem(SIDEBAR_KEY);
    return value === "expanded" || value === "rail" ? value : null;
  } catch {
    return null;
  }
}

export const useShell = create<{
  sidebar: SidebarPreference;
  toggleSidebar: (expanded: boolean) => void;
}>()((set) => ({
  sidebar: readSidebar(),
  toggleSidebar: (expanded) => {
    const sidebar = expanded ? "rail" : "expanded";
    set({ sidebar });
    try {
      localStorage.setItem(SIDEBAR_KEY, sidebar);
    } catch {
      // The choice still applies for this session if storage is unavailable.
    }
  },
}));
