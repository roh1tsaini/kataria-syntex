/**
 * A record opened from another page, such as a challan from an order or from
 * search, or a part of Settings from its list, goes back to that page. Whoever opens it marks the history entry.
 */
const MARK = "openedFrom";
export const OPENED_FROM = { [MARK]: true } as const;

function entry(): { idx: number; marked: boolean } {
  const state: unknown = window.history.state;
  if (state === null || typeof state !== "object")
    return { idx: 0, marked: false };
  const idx = "idx" in state && typeof state.idx === "number" ? state.idx : 0;
  const own = "usr" in state ? state.usr : null;
  return {
    idx,
    marked: own !== null && typeof own === "object" && MARK in own,
  };
}

/** The history place a marked page was opened from, or null. Read it on the
 *  page's first render, while the address is still the one it was opened by. */
export function openedFrom(): number | null {
  const { idx, marked } = entry();
  return marked && idx > 0 ? idx - 1 : null;
}

/** How far to go to return to `place`, past an edit that was saved since. */
export const stepsBackTo = (place: number): number =>
  Math.min(-1, place - entry().idx);
