import { useSyncExternalStore } from "react";
import { useShell } from "@/store/shell";
import { hasPendingSave, subscribePendingSave } from "@/ui/lib/save-guard";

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
  if (phonePresentation === undefined || !hasPendingSave())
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
  return () => {
    media();
    pending();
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
  return useSyncExternalStore(
    subscribeWide,
    () => mediaList(WIDE_QUERY).matches,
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

function subscribeWide(onChange: () => void) {
  return subscribe(WIDE_QUERY, onChange);
}

// Without a saved choice the wide sidebar starts open from 1024px and closed
// between 768px and 1023px, leaving room for the page.
const SIDEBAR_OPEN_QUERY = "(min-width: 1024px)";

function subscribeSidebar(onChange: () => void) {
  return subscribe(SIDEBAR_OPEN_QUERY, onChange);
}

/** The wide sidebar's effective state: the saved choice, else the default. */
export function useSidebarOpen() {
  const preference = useShell((state) => state.sidebar);
  const defaultOpen = useSyncExternalStore(
    subscribeSidebar,
    () => mediaList(SIDEBAR_OPEN_QUERY).matches,
    () => true,
  );
  return preference ? preference === "open" : defaultOpen;
}
