import { useMemo, useSyncExternalStore } from "react";
import { syncNativeAppearance, normalizeColorHex } from "@/lib/platform";
import { getMotionTiming } from "@/ui/lib/motion";
import {
  APPEARANCE_KEYS,
  DEFAULT_BORDER_CONTRAST,
  DEFAULT_CONTRAST,
  DEFAULT_CONTRAST_COLOR,
  DEFAULT_HAPTICS_ENABLED,
  DEFAULT_TEXT_SIZE,
  applyAppearance,
  isHapticsEnabled,
  parseBorderContrast,
  parseContrast,
  parseContrastColor,
  parseSkin,
  parseTextSize,
  parseThemePreference,
  resolveTheme,
  snapTextSize,
  storedChoice,
  storedTextSize,
  subscribeHaptics,
  type BorderContrast,
  type Contrast,
  type ContrastColor,
  type Skin,
  type Theme,
  type ThemePreference,
} from "@/ui/lib/appearance";

export {
  DEFAULT_TEXT_SIZE,
  MAX_TEXT_SIZE,
  MIN_TEXT_SIZE,
  SKINS,
  TEXT_SIZE_STEP,
} from "@/ui/lib/appearance";
export type {
  BorderContrast,
  Contrast,
  ContrastColor,
  Skin,
  Theme,
  ThemePreference,
};

const THEME_KEY = APPEARANCE_KEYS.theme;
const SKIN_KEY = APPEARANCE_KEYS.skin;
const TEXT_SIZE_KEY = APPEARANCE_KEYS.textSize;
const CONTRAST_KEY = APPEARANCE_KEYS.contrast;
const BORDER_CONTRAST_KEY = APPEARANCE_KEYS.borderContrast;
const CONTRAST_COLOR_KEY = APPEARANCE_KEYS.contrastColor;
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
  "--info",
  "--update",
  // The soft status fills are registered colors too, so a badge keeps its tint
  // on the same curve as the card it sits on instead of snapping mid-switch.
  "--destructive-soft",
  "--success-soft",
  "--warning-soft",
  "--info-soft",
  "--update-soft",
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

let preference = parseThemePreference(read(THEME_KEY));
let skin = parseSkin(read(SKIN_KEY));
let textSize = parseTextSize(read(TEXT_SIZE_KEY));
let contrast = parseContrast(read(CONTRAST_KEY));
let borderContrast = parseBorderContrast(read(BORDER_CONTRAST_KEY));
let contrastColor = parseContrastColor(read(CONTRAST_COLOR_KEY));
let theme: Theme = resolveTheme(preference, systemMode.matches);
let modeTransitionTimeout: ReturnType<typeof setTimeout> | undefined;
let activeModeAnimations: Animation[] = [];
type ViewTransitionLike = {
  finished: Promise<void>;
  skipTransition: () => void;
};
type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => ViewTransitionLike;
};
let activeViewTransition: ViewTransitionLike | undefined;
let modeTransitionToken = 0;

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
  syncNativeAppearance(theme, background, resolvedColor("--card"));
  return true;
}

/** Color syntaxes a token value can carry once the browser has computed it.
 *  Anything else (`var(...)`, an unset token) needs the probing element. */
const COLOR_VALUE = /^(#|rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color\()/i;

/** A color token resolved to a plain color string the desktop host accepts,
 *  whatever contrast mix produced it. Undefined when it cannot be read. */
function resolvedColor(token: string): string | undefined {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(token)
    .trim();
  // The color tokens register as `<color>`, so the browser computes them to a
  // color the shell can normalize directly, with no element needed in the
  // common case. A probe stays only for tokens that do not compute to a color.
  if (COLOR_VALUE.test(value)) {
    const direct = normalizeColorHex(value);
    if (direct) return direct;
  }
  const body = document.body;
  if (!body) return undefined;
  const probe = document.createElement("span");
  probe.style.display = "none";
  probe.style.color = `var(${token})`;
  body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  if (!color) return undefined;
  return normalizeColorHex(color) ?? color;
}

function apply() {
  theme = resolveTheme(preference, systemMode.matches);
  applyAppearance(document.documentElement, {
    theme,
    skin,
    textSize,
    contrast,
    borderContrast,
    contrastColor,
  });

  // Report the destination token; an interpolating body color can still be
  // the previous theme. Development styles may arrive after module startup.
  if (!syncThemeBackground()) requestAnimationFrame(syncThemeBackground);
}

function stopModeAnimations() {
  clearTimeout(modeTransitionTimeout);
  activeModeAnimations.forEach((animation) => animation.cancel());
  activeModeAnimations = [];
  modeTransitionTimeout = undefined;
  modeTransitionToken += 1;
  const transition = activeViewTransition;
  activeViewTransition = undefined;
  if (transition) {
    try {
      transition.skipTransition();
    } catch {
      // The transition already finished or was skipped.
    }
  }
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
  const startViewTransition = (document as ViewTransitionDocument)
    .startViewTransition;

  // A view transition snapshots the outgoing page and crossfades it into the
  // incoming one on the compositor. It avoids interpolating every semantic
  // color token on every element, which is what made the old switch stutter
  // on large registers.
  if (canAnimate && typeof startViewTransition === "function") {
    stopModeAnimations();
    const token = ++modeTransitionToken;
    root.toggleAttribute("data-mode-transition", true);
    try {
      const transition = startViewTransition.call(document, () => {
        apply();
      });
      activeViewTransition = transition;
      void transition.finished.finally(() => {
        if (token !== modeTransitionToken) return;
        activeViewTransition = undefined;
        root.removeAttribute("data-mode-transition");
        syncThemeBackground();
      });
      return;
    } catch {
      root.removeAttribute("data-mode-transition");
    }
  }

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
    // Read every destination surface and text token before starting any
    // animation: High and Maximum contrast mix secondary and muted text with
    // --background, so starting the surface animation first would capture the
    // outgoing canvas instead of the settled destination.
    const destination = elements.map((element) => ({
      surfaces: paletteColors(element, MODE_SURFACE_COLORS),
      text: paletteColors(element, MODE_TEXT_COLORS),
    }));
    elements.forEach((element, index) => {
      animations.push(
        element.animate(
          [current[index].surfaces, destination[index].surfaces],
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
        element.animate([current[index].text, destination[index].text], {
          delay: textSwitchDelay,
          duration: 0,
          easing: "steps(1, end)",
          fill: "both",
        }),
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
    activeModeAnimations.length > 0 ||
    modeTransitionTimeout !== undefined ||
    activeViewTransition !== undefined;
  stopModeAnimations();
  document.documentElement.removeAttribute("data-mode-transition");
  // Land on the destination palette immediately instead of easing there.
  apply();
  if (hadMotion) syncThemeBackground();
}

/**
 * Applies a palette change (skin or contrast). It takes priority over an
 * outgoing light and dark switch: that animation was captured for the old
 * palette, so the page lands at once on the new destination instead.
 */
function applyPalette() {
  stopModeAnimations();
  document.documentElement.removeAttribute("data-mode-transition");
  apply();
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
    preference = parseThemePreference(read(THEME_KEY));
    skin = parseSkin(read(SKIN_KEY));
    textSize = parseTextSize(read(TEXT_SIZE_KEY));
    contrast = parseContrast(read(CONTRAST_KEY));
    borderContrast = parseBorderContrast(read(BORDER_CONTRAST_KEY));
    contrastColor = parseContrastColor(read(CONTRAST_COLOR_KEY));
  } else if (event.key === THEME_KEY) {
    preference = parseThemePreference(event.newValue);
  } else if (event.key === SKIN_KEY) {
    skin = parseSkin(event.newValue);
  } else if (event.key === TEXT_SIZE_KEY) {
    textSize = parseTextSize(event.newValue);
  } else if (event.key === CONTRAST_KEY) {
    contrast = parseContrast(event.newValue);
  } else if (event.key === BORDER_CONTRAST_KEY) {
    borderContrast = parseBorderContrast(event.newValue);
  } else if (event.key === CONTRAST_COLOR_KEY) {
    contrastColor = parseContrastColor(event.newValue);
  } else return;
  if (event.key === THEME_KEY || event.key === null) applyThemeWithMotion();
  else if (event.key === TEXT_SIZE_KEY) apply();
  else applyPalette();
  emit();
});

function setTheme(next: ThemePreference) {
  preference = next;
  persist(THEME_KEY, next === "system" ? null : next);
  applyThemeWithMotion();
  emit();
}

function setSkin(next: Skin) {
  skin = parseSkin(next);
  persist(SKIN_KEY, skin);
  applyPalette();
  emit();
}

function toggleTheme() {
  setTheme(theme === "dark" ? "light" : "dark");
}

function setTextSize(next: number) {
  textSize = snapTextSize(next);
  persist(TEXT_SIZE_KEY, storedTextSize(textSize));
  apply();
  emit();
}

function resetTextSize() {
  setTextSize(DEFAULT_TEXT_SIZE);
}

function setContrast(next: Contrast) {
  contrast = parseContrast(next);
  persist(CONTRAST_KEY, storedChoice(contrast, DEFAULT_CONTRAST));
  applyPalette();
  emit();
}

function setBorderContrast(next: BorderContrast) {
  borderContrast = parseBorderContrast(next);
  persist(
    BORDER_CONTRAST_KEY,
    storedChoice(borderContrast, DEFAULT_BORDER_CONTRAST),
  );
  applyPalette();
  emit();
}

function setContrastColor(next: ContrastColor) {
  contrastColor = parseContrastColor(next);
  persist(
    CONTRAST_COLOR_KEY,
    storedChoice(contrastColor, DEFAULT_CONTRAST_COLOR),
  );
  applyPalette();
  emit();
}

function resetContrast() {
  contrast = DEFAULT_CONTRAST;
  borderContrast = DEFAULT_BORDER_CONTRAST;
  contrastColor = DEFAULT_CONTRAST_COLOR;
  for (const key of [CONTRAST_KEY, BORDER_CONTRAST_KEY, CONTRAST_COLOR_KEY])
    persist(key, null);
  applyPalette();
  emit();
}

/**
 * Appearance actions. They are module functions, so their identity is
 * stable across renders and they also work outside React.
 */
export const appearanceActions = {
  setTheme,
  setSkin,
  toggleTheme,
  setTextSize,
  resetTextSize,
  setContrast,
  setBorderContrast,
  setContrastColor,
  resetContrast,
} as const;

/** The saved appearance as one snapshot, for code outside React. */
export function getAppearance() {
  return {
    theme,
    preference,
    skin,
    textSize,
    contrast,
    borderContrast,
    contrastColor,
  };
}

function useStoreValue<T>(value: () => T) {
  return useSyncExternalStore(subscribe, value, value);
}

export function useHapticsEnabled(): boolean {
  return useSyncExternalStore(
    subscribeHaptics,
    isHapticsEnabled,
    () => DEFAULT_HAPTICS_ENABLED,
  );
}

export function useTheme() {
  const currentTheme = useStoreValue(() => theme);
  const currentPreference = useStoreValue(() => preference);
  const currentSkin = useStoreValue(() => skin);
  const currentTextSize = useStoreValue(() => textSize);
  const currentContrast = useStoreValue(() => contrast);
  const currentBorderContrast = useStoreValue(() => borderContrast);
  const currentContrastColor = useStoreValue(() => contrastColor);
  // One value per appearance change: a fresh object literal on every render
  // re-ran every consumer effect that lists the theme it reads.
  return useMemo(
    () => ({
      theme: currentTheme,
      preference: currentPreference,
      skin: currentSkin,
      textSize: currentTextSize,
      contrast: currentContrast,
      borderContrast: currentBorderContrast,
      contrastColor: currentContrastColor,
      ...appearanceActions,
    }),
    [
      currentTheme,
      currentPreference,
      currentSkin,
      currentTextSize,
      currentContrast,
      currentBorderContrast,
      currentContrastColor,
    ],
  );
}
