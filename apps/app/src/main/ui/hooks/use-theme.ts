import { useCallback, useSyncExternalStore } from "react";
import { syncNativeAppearance } from "@/lib/platform";
import { getMotionTiming } from "@/ui/lib/motion";

export type Theme = "light" | "dark";
export type ThemePreference = Theme | "system";
export type Skin = "tokyo" | "solar-blue" | "matcha" | "nord" | "graphite";
export const MIN_TEXT_SIZE = 90;
export const MAX_TEXT_SIZE = 150;
export const TEXT_SIZE_STEP = 5;
const DEFAULT_TEXT_SIZE = 100;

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
const TEXT_SIZE_KEY = "kataria-text-size.v1";
const DEFAULT_SKIN: Skin = "tokyo";
// Foreground tokens switch at the visual midpoint of the shared --ease-theme
// curve, not at half of the elapsed time (the curve is front-loaded).
const MODE_TEXT_SWITCH_FRACTION = 0.35;
const MODE_SURFACE_COLORS = [
  "--background",
  "--card",
  "--popover",
  "--sidebar",
  "--muted",
  "--accent",
  "--border",
  "--input",
  "--primary",
  "--destructive",
  "--success",
  "--warning",
] as const;
const MODE_TEXT_COLORS = [
  "--foreground",
  "--secondary-foreground",
  "--muted-foreground",
  "--primary-foreground",
  "--accent-foreground",
] as const;
const listeners = new Set<() => void>();
const systemMode = window.matchMedia("(prefers-color-scheme: dark)");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const noAnimatePreferences = window.matchMedia(
  "(forced-colors: active), (prefers-contrast: more)",
);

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

function parseTextSize(value: string | null): number {
  const parsed = Number(value);
  return value !== null &&
    Number.isInteger(parsed) &&
    parsed >= MIN_TEXT_SIZE &&
    parsed <= MAX_TEXT_SIZE &&
    (parsed - MIN_TEXT_SIZE) % TEXT_SIZE_STEP === 0
    ? parsed
    : DEFAULT_TEXT_SIZE;
}

let preference = parsePreference(read(THEME_KEY));
let skin = parseSkin(read(SKIN_KEY));
let textSize = parseTextSize(read(TEXT_SIZE_KEY));
let theme: Theme =
  preference === "system"
    ? systemMode.matches
      ? "dark"
      : "light"
    : preference;
let modeTransitionTimeout: ReturnType<typeof setTimeout> | undefined;
let activeModeAnimations: Animation[] = [];

function emit() {
  listeners.forEach((listener) => listener());
}

function syncThemeBackground() {
  const root = document.documentElement;
  const background = getComputedStyle(root)
    .getPropertyValue("--background")
    .trim();
  if (!background) return false;
  const themeColor = document.getElementById("app-theme-color");
  document.getElementById("app-theme-color-dark")?.remove();
  themeColor?.setAttribute("content", background);
  themeColor?.removeAttribute("media");
  root.style.removeProperty("background-color");
  syncNativeAppearance(theme, background);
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
  root.dataset.textSize = String(textSize);
  root.toggleAttribute("data-text-large", textSize > DEFAULT_TEXT_SIZE);
  root.style.setProperty("--text-scale", String(textSize / 100));
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;

  // Report the destination token; an interpolating body color can still be
  // the previous theme. Development styles may arrive after module startup.
  if (!syncThemeBackground()) requestAnimationFrame(syncThemeBackground);
}

function stopModeAnimations() {
  clearTimeout(modeTransitionTimeout);
  activeModeAnimations.forEach((animation) => animation.cancel());
  activeModeAnimations = [];
  modeTransitionTimeout = undefined;
}

function paletteColors(element: Element, names: readonly string[]) {
  const style = getComputedStyle(element);
  return Object.fromEntries(
    names.map((name) => [name, style.getPropertyValue(name).trim()]),
  );
}

function applyThemeWithMotion() {
  const nextTheme: Theme =
    preference === "system"
      ? systemMode.matches
        ? "dark"
        : "light"
      : preference;
  const root = document.documentElement;
  if (nextTheme === theme) {
    apply();
    return;
  }

  const themeTiming = getMotionTiming("theme");
  const canAnimate =
    document.visibilityState === "visible" &&
    !reducedMotion.matches &&
    !noAnimatePreferences.matches &&
    themeTiming.duration > 0 &&
    typeof CSS !== "undefined" &&
    typeof CSS.registerProperty === "function" &&
    typeof root.animate === "function";

  // Capture live colors before cancelling the old motion: this lets a quick
  // reverse start at exactly the color already visible on screen.
  // Mode preview scenes keep their own fixed light/dark palette. Animating
  // those extra color properties on every switch adds work without changing
  // their appearance.
  const elements = canAnimate
    ? [
        root,
        ...root.querySelectorAll<HTMLElement>(
          "[data-skin]:not([data-mode-preview])",
        ),
      ]
    : [];
  const current = elements.map((element) => ({
    surfaces: paletteColors(element, MODE_SURFACE_COLORS),
    text: paletteColors(element, MODE_TEXT_COLORS),
  }));

  stopModeAnimations();
  root.toggleAttribute("data-mode-transition", canAnimate);
  apply();
  if (!canAnimate) return;

  try {
    const textSwitchDelay = Math.round(
      themeTiming.duration * MODE_TEXT_SWITCH_FRACTION,
    );
    const animations: Animation[] = [];
    activeModeAnimations = animations;
    elements.forEach((element, index) => {
      animations.push(
        element.animate(
          [
            current[index].surfaces,
            paletteColors(element, MODE_SURFACE_COLORS),
          ],
          {
            duration: themeTiming.duration,
            easing: themeTiming.easing,
            fill: "both",
          },
        ),
      );
      // Keep labels readable by changing contrast when the eased surfaces
      // reach the visual midpoint, not halfway through the clock duration.
      animations.push(
        element.animate(
          [current[index].text, paletteColors(element, MODE_TEXT_COLORS)],
          {
            delay: textSwitchDelay,
            duration: 0,
            easing: "steps(1, end)",
            fill: "both",
          },
        ),
      );
    });
    requestAnimationFrame((frameTime) => {
      if (activeModeAnimations !== animations) return;
      animations.forEach((animation) => {
        if (animation.pending) {
          animation.startTime = frameTime;
        }
      });
      // Cleanup shares the start frame so a busy render cannot shorten the fade.
      modeTransitionTimeout = setTimeout(() => {
        if (activeModeAnimations !== animations) return;
        stopModeAnimations();
        root.removeAttribute("data-mode-transition");
        syncThemeBackground();
      }, themeTiming.duration + 40);
    });
  } catch {
    stopModeAnimations();
    root.removeAttribute("data-mode-transition");
  }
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
  applyThemeWithMotion();
  emit();
});

function cancelModeTransition() {
  const hadMotion =
    activeModeAnimations.length > 0 || modeTransitionTimeout !== undefined;
  stopModeAnimations();
  document.documentElement.removeAttribute("data-mode-transition");
  // Land on the destination palette immediately instead of easing there.
  apply();
  if (hadMotion) syncThemeBackground();
}

// Follow reduced-motion and contrast preferences while a switch is in flight.
reducedMotion.addEventListener("change", (event) => {
  if (event.matches) cancelModeTransition();
});
noAnimatePreferences.addEventListener("change", (event) => {
  if (event.matches) cancelModeTransition();
});

window.addEventListener("storage", (event) => {
  if (event.key === null) {
    preference = parsePreference(read(THEME_KEY));
    skin = parseSkin(read(SKIN_KEY));
    textSize = parseTextSize(read(TEXT_SIZE_KEY));
  } else if (event.key === THEME_KEY) {
    preference = parsePreference(event.newValue);
  } else if (event.key === SKIN_KEY) {
    skin = parseSkin(event.newValue);
  } else if (event.key === TEXT_SIZE_KEY) {
    textSize = parseTextSize(event.newValue);
  } else return;
  if (event.key === THEME_KEY || event.key === null) applyThemeWithMotion();
  else apply();
  emit();
});

function savePreference(next: ThemePreference) {
  preference = next;
  persist(THEME_KEY, next === "system" ? null : next);
  applyThemeWithMotion();
  emit();
}

function saveSkin(next: Skin) {
  // Choosing a different skin takes priority over the outgoing mode palette.
  stopModeAnimations();
  document.documentElement.removeAttribute("data-mode-transition");
  skin = next;
  persist(SKIN_KEY, next);
  apply();
  emit();
}

function saveTextSize(next: number) {
  textSize = Math.min(
    MAX_TEXT_SIZE,
    Math.max(
      MIN_TEXT_SIZE,
      Math.round((next - MIN_TEXT_SIZE) / TEXT_SIZE_STEP) * TEXT_SIZE_STEP +
        MIN_TEXT_SIZE,
    ),
  );
  persist(
    TEXT_SIZE_KEY,
    textSize === DEFAULT_TEXT_SIZE ? null : String(textSize),
  );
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
  const selectedTextSize = useSyncExternalStore(
    subscribe,
    () => textSize,
    () => textSize,
  );
  const setTheme = useCallback(
    (next: ThemePreference) => savePreference(next),
    [],
  );
  const setSkin = useCallback((next: Skin) => saveSkin(next), []);
  const setTextSize = useCallback((next: number) => saveTextSize(next), []);
  const toggleTheme = useCallback(
    () => savePreference(theme === "dark" ? "light" : "dark"),
    [],
  );
  return {
    theme: resolvedTheme,
    preference: selectedPreference,
    skin: selectedSkin,
    textSize: selectedTextSize,
    setTheme,
    setSkin,
    setTextSize,
    toggleTheme,
  };
}
