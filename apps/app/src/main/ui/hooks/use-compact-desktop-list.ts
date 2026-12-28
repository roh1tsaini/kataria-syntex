import { useSyncExternalStore } from "react";
import { useCalculatorDock } from "@/store/calculator-dock";
import { useSidebarOpen } from "@/ui/hooks/use-form-factor";

/** The window width a one-line list needs, with the sidebar open. */
const LIST_W = 1280;
/** What a calculator joined to the sidebar takes from the page. */
const DOCK_W = 288;
/** What closing the sidebar gives back to the page. */
const RAIL_GAIN_W = 196;

const lists = new Map<number, MediaQueryList>();
function listFor(width: number) {
  let list = lists.get(width);
  if (!list) {
    list = window.matchMedia(`(min-width: ${width}px)`);
    lists.set(width, list);
  }
  return list;
}

/** True while the page has room for one-line rows instead of cards. */
export function useCompactDesktopList(): boolean {
  const joined = useCalculatorDock((state) => state.joined);
  const sidebarOpen = useSidebarOpen();
  const width = joined
    ? LIST_W + DOCK_W - (sidebarOpen ? 0 : RAIL_GAIN_W)
    : LIST_W;
  return useSyncExternalStore(
    (onChange) => {
      const list = listFor(width);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => listFor(width).matches,
    () => false,
  );
}
