import { useCallback, useSyncExternalStore } from "react";
import { useShell } from "@/store/shell";
import { hasPendingSave, subscribePendingSave } from "@/ui/lib/save-guard";
import {
  anyTabHasUnsavedWork,
  subscribeWorkTabDirty,
} from "@/ui/lib/tab-work-state";

/** The one breakpoint both the CSS layout and this module read. */
const WIDE_QUERY = "(min-width: 768px)";

let phonePresentation: boolean | undefined;
// One MediaQueryList per query: snapshots run on every render of every
// consumer, and `matchMedia` allocates a new list on each call.
const mediaLists = new Map<string, MediaQueryList>();
function mediaList(query: string) {
  let list = mediaLists.get(query);
  if (!list) {
    list = window.matchMedia(query);
    mediaLists.set(query, list);
  }
  return list;
}

function phoneSnapshot() {
  // CSS still reflows, but swapping the shell's React tree mid-save would
  // discard its controller. Apply that presentation change once it settles.
  if (
    phonePresentation === undefined ||
    (!hasPendingSave() && !anyTabHasUnsavedWork())
  )
    phonePresentation = !mediaList(WIDE_QUERY).matches;
  return phonePresentation;
}
function subscribe(query: string, onChange: () => void) {
  const media = mediaList(query);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
export function useFormFactor() {
  return useSyncExternalStore(subscribePhone, phoneSnapshot, () => false);
}

function subscribePhone(onChange: () => void) {
  const media = subscribe(WIDE_QUERY, onChange);
  const pending = subscribePendingSave(onChange);
  const tabDirty = subscribeWorkTabDirty(onChange);
  return () => {
    media();
    pending();
    tabDirty();
  };
}

/**
 * The layout the CSS is painting right now, with no pending-save hold.
 *
 * `useFormFactor` delays its presentation swap until an unresolved save
 * settles, which is right for the React tree. A popup's motion marker cannot
 * use that held value: `@media (width < 768px)` moves the same popup to the
 * bottom of the screen straight away, so a held marker would slide a centered
 * wide dialog up from below, or drop the travel from an island the CSS has
 * already re-anchored. Motion reads this instead.
 */
export function useWideLayout() {
  return useMediaQuery(WIDE_QUERY);
}

/** Whether a media query holds now. */
export function useMediaQuery(query: string) {
  return useSyncExternalStore(
    useCallback((onChange: () => void) => subscribe(query, onChange), [query]),
    () => mediaList(query).matches,
    () => true,
  );
}

/**
 * The wide layout the CSS paints right now, read outside a render: a component
 * that is being torn down by the breakpoint states which layout replaced it.
 */
export function wideLayoutNow() {
  return mediaList(WIDE_QUERY).matches;
}

/** True when the current viewport is the phone layout, read outside a render. */
export function phoneLayoutNow() {
  return typeof window !== "undefined" && !mediaList(WIDE_QUERY).matches;
}

// Without a saved choice the wide sidebar follows the two width bands: open
// on wide layouts and closed on phones.
/**
 * The wide sidebar's effective state: the saved choice, else the default. Beside
 * an attached calculator it is closed until the person opens it there.
 */
export function useSidebarOpen() {
  const preference = useShell((state) => state.sidebar);
  const joined = useShell((state) => state.calculatorJoined);
  const besideCalculator = useShell((state) => state.openBesideCalculator);
  const defaultOpen = useWideLayout();
  if (joined) return besideCalculator;
  return preference ? preference === "open" : defaultOpen;
}
