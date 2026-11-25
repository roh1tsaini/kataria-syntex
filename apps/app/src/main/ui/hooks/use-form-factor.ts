import { useSyncExternalStore } from "react";
import { useShell } from "@/store/shell";
import { hasPendingSave, subscribePendingSave } from "@/ui/lib/save-guard";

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
    phonePresentation = !mediaList("(min-width: 768px)").matches;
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
  const media = subscribe("(min-width: 768px)", onChange);
  const pending = subscribePendingSave(onChange);
  return () => {
    media();
    pending();
  };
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
