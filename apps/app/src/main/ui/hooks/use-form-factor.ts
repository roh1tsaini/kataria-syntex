import { useSyncExternalStore } from "react";
function subscribe(query: string, onChange: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
export function useFormFactor() {
  return useSyncExternalStore(
    subscribePhone,
    () => !window.matchMedia("(min-width: 768px)").matches,
    () => false,
  );
}

function subscribePhone(onChange: () => void) {
  return subscribe("(min-width: 768px)", onChange);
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
