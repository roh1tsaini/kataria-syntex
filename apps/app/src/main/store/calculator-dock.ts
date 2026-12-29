import { create } from "zustand";

const KEY = "threads-calculator-docked.v1";
/** Below this the page beside a joined calculator would be too narrow. */
const ROOM_QUERY = "(min-width: 1100px)";

function readDocked(): boolean {
  try {
    return localStorage.getItem(KEY) !== "0";
  } catch {
    return true;
  }
}

type CalculatorDockState = {
  /** The person's choice on this device; joined to the sidebar by default. */
  docked: boolean;
  setDocked: (docked: boolean) => void;
};

export const useCalculatorDock = create<CalculatorDockState>()((set) => ({
  docked: readDocked(),
  setDocked: (docked) => {
    set({ docked });
    try {
      localStorage.setItem(KEY, docked ? "1" : "0");
    } catch {
      // The choice still holds until the app closes.
    }
  },
}));

let room: MediaQueryList | null = null;
const roomList = () => (room ??= window.matchMedia(ROOM_QUERY));
export const hasDockRoom = () => roomList().matches;
export function subscribeDockRoom(onChange: () => void) {
  const list = roomList();
  list.addEventListener("change", onChange);
  return () => list.removeEventListener("change", onChange);
}
