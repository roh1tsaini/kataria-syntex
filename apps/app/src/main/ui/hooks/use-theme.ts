import { useCallback, useSyncExternalStore } from "react";
import { reportThemeBackground } from "@/lib/platform";

type Theme = "light" | "dark";
export type ThemePreference = Theme | "system";
type ToggleThemeEvent =
  | React.MouseEvent
  | MouseEvent
  | { clientX: number; clientY: number }
  | undefined;
const THEME_KEY = "kataria-theme";
const listeners = new Set<() => void>();
function systemTheme(): Theme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}
function stored(): Theme | null {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}
let current: Theme = stored() ?? systemTheme();
const preference = (): ThemePreference => stored() ?? "system";
const emit = () => listeners.forEach((listener) => listener());
function apply(theme: Theme) {
  current = theme;
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  const context = document.createElement("canvas").getContext("2d");
  if (context && document.body) {
    context.fillStyle = getComputedStyle(document.body).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    reportThemeBackground("rgb(" + red + ", " + green + ", " + blue + ")");
  }
}
export function initTheme() {
  apply(stored() ?? systemTheme());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function reconcile() {
  apply(stored() ?? systemTheme());
  emit();
}
window
  .matchMedia("(prefers-color-scheme: dark)")
  .addEventListener("change", () => {
    if (!stored()) reconcile();
  });
window.addEventListener("storage", (event) => {
  if (event.key === THEME_KEY || event.key === null) reconcile();
});
function save(mode: ThemePreference) {
  try {
    if (mode === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, mode);
  } catch {
    /* The selected theme still applies in this window. */
  }
  apply(mode === "system" ? systemTheme() : mode);
  emit();
}
export function useTheme() {
  const theme = useSyncExternalStore(
    subscribe,
    () => current,
    () => current,
  );
  const selected = useSyncExternalStore(subscribe, preference, preference);
  const setTheme = useCallback((mode: ThemePreference) => save(mode), []);
  const toggleTheme = useCallback(
    (_event?: ToggleThemeEvent) => save(current === "dark" ? "light" : "dark"),
    [],
  );
  return { theme, preference: selected, setTheme, toggleTheme };
}
