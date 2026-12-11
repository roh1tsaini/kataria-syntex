import { useEffect, useRef } from "react";

/**
 * Close field layers when the navigation launcher opens. The event and its
 * hook live here, not next to the launcher that dispatches it: every popup,
 * sheet, menu and dialog family subscribes to it, and importing the launcher
 * module for ten lines pulled the whole search page into every form chunk.
 */
export const CHOICE_OPEN_EVENT = "kataria:choice-open";

/** Lets field popups close when the page launcher opens. */
export function useCloseOnChoiceOpen(close: () => void, enabled = true) {
  const ref = useRef(close);
  ref.current = close;
  useEffect(() => {
    if (!enabled) return;
    const listener = () => ref.current();
    document.addEventListener(CHOICE_OPEN_EVENT, listener);
    return () => document.removeEventListener(CHOICE_OPEN_EVENT, listener);
  }, [enabled]);
}
