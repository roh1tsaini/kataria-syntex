import { useCallback, useSyncExternalStore } from "react";
import { reportThemeBackground } from "@/lib/platform";

export type Theme = "light" | "dark";
export type ThemePreference = Theme | "system";
export type Skin = "tokyo" | "solar-blue" | "matcha" | "nord" | "graphite";

export const SKINS: readonly {
  value: Skin;
  label: string;
  description: string;
}[] = [
  { value: "tokyo", label: "Tokyo", description: "Quiet indigo" },
  { value: "solar-blue", label: "Solar Blue", description: "Clear and crisp" },
  { value: "matcha", label: "Matcha", description: "Natural green" },
  { value: "nord", label: "Nord", description: "Cool slate" },
  { value: "graphite", label: "Graphite", description: "Pure essentials" },
];

const THEME_KEY = "kataria-theme";
const SKIN_KEY = "kataria-skin.v1";
const DEFAULT_SKIN: Skin = "tokyo";
const listeners = new Set<() => void>();
const systemMode = window.matchMedia("(prefers-color-scheme: dark)");

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function parsePreference(value: string | null): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

function parseSkin(value: string | null): Skin {
  return SKINS.find((skin) => skin.value === value)?.value ?? DEFAULT_SKIN;
}

let preference = parsePreference(read(THEME_KEY));
let skin = parseSkin(read(SKIN_KEY));
let theme: Theme =
  preference === "system"
    ? systemMode.matches
      ? "dark"
      : "light"
    : preference;

function emit() {
  listeners.forEach((listener) => listener());
}

function syncThemeBackground() {
  const background = getComputedStyle(document.documentElement)
    .getPropertyValue("--background")
    .trim();
  if (!background) return false;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", background);
  reportThemeBackground(background);
  return true;
}

function apply() {
  theme =
    preference === "system"
      ? systemMode.matches
        ? "dark"
        : "light"
      : preference;
  const root = document.documentElement;
  root.dataset.skin = skin;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;

  // Report the destination token; an interpolating body color can still be
  // the previous theme. Development styles may arrive after module startup.
  if (!syncThemeBackground()) requestAnimationFrame(syncThemeBackground);
}

function persist(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // State remains usable for the current window when storage is unavailable.
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function initTheme() {
  apply();
}

systemMode.addEventListener("change", () => {
  if (preference !== "system") return;
  apply();
  emit();
});

window.addEventListener("storage", (event) => {
  if (event.key === null) {
    preference = parsePreference(read(THEME_KEY));
    skin = parseSkin(read(SKIN_KEY));
  } else if (event.key === THEME_KEY) {
    preference = parsePreference(event.newValue);
  } else if (event.key === SKIN_KEY) {
    skin = parseSkin(event.newValue);
  } else return;
  apply();
  emit();
});

function savePreference(next: ThemePreference) {
  preference = next;
  persist(THEME_KEY, next === "system" ? null : next);
  apply();
  emit();
}

function saveSkin(next: Skin) {
  skin = next;
  persist(SKIN_KEY, next);
  apply();
  emit();
}

export function useTheme() {
  const resolvedTheme = useSyncExternalStore(
    subscribe,
    () => theme,
    () => theme,
  );
  const selectedPreference = useSyncExternalStore(
    subscribe,
    () => preference,
    () => preference,
  );
  const selectedSkin = useSyncExternalStore(
    subscribe,
    () => skin,
    () => skin,
  );
  const setTheme = useCallback(
    (next: ThemePreference) => savePreference(next),
    [],
  );
  const setSkin = useCallback((next: Skin) => saveSkin(next), []);
  const toggleTheme = useCallback(
    () => savePreference(theme === "dark" ? "light" : "dark"),
    [],
  );
  return {
    theme: resolvedTheme,
    preference: selectedPreference,
    skin: selectedSkin,
    setTheme,
    setSkin,
    toggleTheme,
  };
}
