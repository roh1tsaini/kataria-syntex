import { useSyncExternalStore } from "react";
const query = "(min-width: 768px)";
function subscribe(onChange: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
export function useFormFactor() {
  return useSyncExternalStore(
    subscribe,
    () => !window.matchMedia(query).matches,
    () => false,
  );
}
