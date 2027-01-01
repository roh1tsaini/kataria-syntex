import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import { hasOpenDialog, isLiveElement } from "@/ui/lib/overlay-registry";
import { nearestScrollContainer } from "@/ui/lib/scroll-container";

/** The actions that stand in the heading row. The others are in the menu. */
export type HeadingActions = "all" | "print" | "none";

/** The narrowest work area, at the normal text size, that holds the number, the
 *  switch and these actions on one line. */
const ROOM_FOR = { all: 880, print: 660 };

/** Opens the next page with the answer of the last one. */
let lastRoom: HeadingActions = "all";

/** What fits beside the title on a PC. A phone has its own bar. */
export function useHeadingActions(
  pageRef: RefObject<HTMLElement | null>,
): HeadingActions {
  const wide = useWideLayout();
  const [room, setRoom] = useState(lastRoom);
  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!wide || !page) return;
    const measure = () => {
      const width = page.clientWidth;
      if (!width) return;
      const scale =
        Number.parseFloat(
          getComputedStyle(page).getPropertyValue("--text-scale"),
        ) || 1;
      const fits = width / Math.max(1, scale);
      lastRoom =
        fits >= ROOM_FOR.all
          ? "all"
          : fits >= ROOM_FOR.print
            ? "print"
            : "none";
      setRoom(lastRoom);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    return () => observer.disconnect();
  }, [pageRef, wide]);
  return wide ? room : "all";
}

/**
 * Lets the paper reach the edges of the work area: nothing scrolls there, so the
 * room kept for a scrollbar goes too. Render it before the paper, which is
 * measured in the same commit.
 */
export function PaperEdges() {
  const markRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const pane = nearestScrollContainer(markRef.current);
    pane?.setAttribute("data-paper-page", "");
    return () => pane?.removeAttribute("data-paper-page");
  }, []);
  return <span ref={markRef} hidden />;
}

/** Escape goes back, unless a popup, a menu or a field of its own takes it. */
export function useEscapeBack(
  pageRef: RefObject<HTMLElement | null>,
  onBack: () => void,
) {
  const wide = useWideLayout();
  const back = useRef(onBack);
  useLayoutEffect(() => {
    back.current = onBack;
  });
  useEffect(() => {
    if (!wide) return;
    let taken = false;
    // Asked before anyone answers the key: a menu is gone once it has.
    const ask = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      taken =
        event.isComposing ||
        hasOpenDialog() ||
        [
          ...document.querySelectorAll<HTMLElement>(
            '[role="menu"], [role="listbox"]',
          ),
        ].some((popup) => isLiveElement(popup) && popup.checkVisibility());
    };
    const answer = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || taken || event.defaultPrevented) return;
      if (!pageRef.current || !isLiveElement(pageRef.current)) return;
      event.preventDefault();
      back.current();
    };
    window.addEventListener("keydown", ask, true);
    window.addEventListener("keydown", answer);
    return () => {
      window.removeEventListener("keydown", ask, true);
      window.removeEventListener("keydown", answer);
    };
  }, [pageRef, wide]);
}
