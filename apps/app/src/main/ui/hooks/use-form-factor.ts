import { useSyncExternalStore } from "react";
import { hasPendingSave, subscribePendingSave } from "@/ui/lib/save-guard";

let phonePresentation: boolean | undefined;

function phoneSnapshot() {
  // CSS still reflows, but swapping the shell's React tree mid-save would
  // discard its controller. Apply that presentation change once it settles.
  if (phonePresentation === undefined || !hasPendingSave())
    phonePresentation = !window.matchMedia("(min-width: 768px)").matches;
  return phonePresentation;
}
function subscribe(query: string, onChange: () => void) {
  const media = window.matchMedia(query);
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

function subscribeSidebar(onChange: () => void) {
  return subscribe("(min-width: 1280px)", onChange);
}

export function useSidebarDefault() {
  return useSyncExternalStore(
    subscribeSidebar,
    () => window.matchMedia("(min-width: 1280px)").matches,
    () => true,
  );
}
