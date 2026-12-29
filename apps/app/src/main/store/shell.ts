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

function saveSidebar(sidebar: "open" | "closed") {
  try {
    localStorage.setItem(SIDEBAR_KEY, sidebar);
  } catch {
    // The choice still applies for this session if storage is unavailable.
  }
}

/**
 * A calculator joined to the sidebar closes it for as long as it is there. That
 * never touches the saved choice, so closing or detaching the calculator, a
 * narrower window and a reload all bring back what the person had.
 */
export const useShell = create<{
  sidebar: SidebarPreference;
  /** The calculator is on screen and joined, so it takes page width. */
  calculatorJoined: boolean;
  /** The person opened the sidebar again beside the joined calculator. */
  openBesideCalculator: boolean;
  toggleSidebar: (open: boolean) => void;
  setCalculatorJoined: (joined: boolean) => void;
}>()((set, get) => ({
  sidebar: readSidebar(),
  calculatorJoined: false,
  openBesideCalculator: false,
  toggleSidebar: (open) => {
    if (get().calculatorJoined) {
      set({ openBesideCalculator: !open });
      return;
    }
    const sidebar = open ? "closed" : "open";
    set({ sidebar });
    saveSidebar(sidebar);
  },
  setCalculatorJoined: (joined) => {
    const { sidebar, openBesideCalculator } = get();
    // A sidebar opened by hand stays open when the calculator leaves.
    const keepOpen = !joined && openBesideCalculator && sidebar === "closed";
    set({
      calculatorJoined: joined,
      openBesideCalculator: false,
      ...(keepOpen ? { sidebar: "open" as const } : {}),
    });
    if (keepOpen) saveSidebar("open");
  },
}));
