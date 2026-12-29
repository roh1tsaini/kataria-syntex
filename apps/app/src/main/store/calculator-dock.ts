import { create } from "zustand";

export type CalculatorSide = "left" | "right";

const SIDE_KEY = "threads-calculator-side.v1";
/** Below this the sidebar and attached calculator cannot both stay open. */
const ROOM_QUERY = "(min-width: 1100px)";

function readSide(): CalculatorSide {
  try {
    return localStorage.getItem(SIDE_KEY) === "right" ? "right" : "left";
  } catch {
    return "left";
  }
}

type CalculatorDockState = {
  /** Which side the wide calculator column attaches to on this device. */
  side: CalculatorSide;
  setSide: (side: CalculatorSide) => void;
};

export const useCalculatorDock = create<CalculatorDockState>()((set) => ({
  side: readSide(),
  setSide: (side) => {
    set({ side });
    try {
      localStorage.setItem(SIDE_KEY, side);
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
