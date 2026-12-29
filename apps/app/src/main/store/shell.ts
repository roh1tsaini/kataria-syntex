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
 * An attached calculator closes the sidebar for as long as it is open. That
 * never touches the saved choice, so closing the calculator or reloading brings
 * back what the person had. From 1100px the sidebar can still be opened beside
 * it; below 1100px opening the sidebar closes the calculator instead.
 */
export const useShell = create<{
  sidebar: SidebarPreference;
  /** The calculator is attached and open, so it takes page width. */
  calculatorJoined: boolean;
  /** The person opened the sidebar again beside the attached calculator. */
  openBesideCalculator: boolean;
  toggleSidebar: (open: boolean) => void;
  setCalculatorJoined: (joined: boolean) => void;
  dropSidebarBesideCalculator: () => void;
  openSidebarFromNarrowCalculator: () => void;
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
    const { sidebar, calculatorJoined, openBesideCalculator } = get();
    if (calculatorJoined === joined) return;
    // A sidebar opened by hand stays open when the calculator leaves.
    const keepOpen = !joined && openBesideCalculator && sidebar === "closed";
    set({
      calculatorJoined: joined,
      openBesideCalculator: false,
      ...(keepOpen ? { sidebar: "open" as const } : {}),
    });
    if (keepOpen) saveSidebar("open");
  },
  dropSidebarBesideCalculator: () => {
    if (!get().openBesideCalculator) return;
    set({ openBesideCalculator: false });
  },
  openSidebarFromNarrowCalculator: () => {
    set({
      sidebar: "open",
      calculatorJoined: false,
      openBesideCalculator: false,
    });
    saveSidebar("open");
  },
}));
