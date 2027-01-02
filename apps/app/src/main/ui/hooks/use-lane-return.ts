import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useNavigationType } from "react-router-dom";
import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import { nearestScrollContainer } from "@/ui/lib/scroll-container";

type Place = { windowKey: string; top: number };

/** Where each column of Home was last scrolled to, for the list it showed. */
const places = new Map<string, Place>();
registerDataCache(() => places.clear());

/**
 * Home leaves the screen while a challan or an order opened from one of its
 * cards is filled in. Coming back, by Back or after the save, finds the columns
 * where they were. Opening Home afresh, or another column, starts at the top.
 */
export function useLaneReturn(activeLane: string) {
  const returning = useNavigationType() === "POP";
  const [openedLane] = useState(activeLane);
  const kept = useRef<Map<string, Place> | null>(null);
  kept.current ??= new Map(returning ? places : []);
  useEffect(() => {
    if (activeLane !== openedLane) kept.current?.clear();
  }, [activeLane, openedLane]);
  return useCallback((lane: string, windowKey: string) => {
    const place = kept.current?.get(lane);
    kept.current?.delete(lane);
    return place?.windowKey === windowKey ? place.top : 0;
  }, []);
}

/** Remembers one column's place, and puts it back once its cards are there. */
export function useLanePlace(
  listRef: RefObject<HTMLElement | null>,
  lane: string,
  windowKey: string,
  shown: boolean,
  takePlace: ReturnType<typeof useLaneReturn>,
) {
  useLayoutEffect(() => {
    const scroller = shown ? nearestScrollContainer(listRef.current) : null;
    if (!scroller) return;
    const top = takePlace(lane, windowKey);
    const place = () => {
      scroller.scrollTop = top;
    };
    let frame = 0;
    if (top > 0) {
      place();
      // The shell starts a new page at its top in this same commit.
      frame = requestAnimationFrame(place);
    }
    const remember = () => {
      // Leaving resets the shared scroller, which is nobody's choice.
      if (window.location.pathname === "/")
        places.set(lane, { windowKey, top: scroller.scrollTop });
    };
    scroller.addEventListener("scroll", remember, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", remember);
    };
  }, [lane, listRef, shown, takePlace, windowKey]);
}
