"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { Segmented, type SegmentedOption } from "@/components/ui/segmented";
import { themeColors } from "@/content/brand";
import { copy } from "@/content/copy";

type Preference = "system" | "light" | "dark";

/** Same key and values as the business app; absent means System. */
const STORAGE_KEY = "kataria-theme";
const listeners = new Set<() => void>();
let settleTimer: number | undefined;

const options: SegmentedOption<Preference>[] = [
  { id: "system", label: copy.theme.system, icon: <Monitor aria-hidden /> },
  { id: "light", label: copy.theme.light, icon: <Sun aria-hidden /> },
  { id: "dark", label: copy.theme.dark, icon: <Moon aria-hidden /> },
];

function parse(value: string | null | undefined): Preference {
  return value === "light" || value === "dark" ? value : "system";
}

/** The inline theme script in the root layout sets `data-theme` before paint; React reads it back. */
function currentPreference(): Preference {
  return parse(document.documentElement.dataset.theme);
}

/** Browser chrome follows the pick; System keeps one colour per scheme. */
function syncThemeColor(preference: Preference) {
  for (const meta of document.querySelectorAll<HTMLMetaElement>(
    'meta[name="theme-color"]',
  )) {
    const scheme = meta.media.includes("dark") ? "dark" : "light";
    meta.content = themeColors[preference === "system" ? scheme : preference];
  }
}

function themeDuration() {
  const value = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(
      "--duration-theme",
    ),
  );
  return Number.isFinite(value) ? value : 0;
}

/**
 * Switches the palette. A pick made here eases the live colours for 200 ms
 * (globals.css `data-mode-transition`); a change from another tab lands at
 * once, and reduced motion skips the easing.
 */
function applyPreference(preference: Preference, animate: boolean) {
  const root = document.documentElement;
  if (preference === currentPreference()) return;
  const duration = themeDuration();
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.clearTimeout(settleTimer);
  if (animate && !reduced && duration > 0) {
    root.setAttribute("data-mode-transition", "");
    settleTimer = window.setTimeout(
      () => root.removeAttribute("data-mode-transition"),
      duration + 40,
    );
  } else {
    root.removeAttribute("data-mode-transition");
  }
  if (preference === "system") delete root.dataset.theme;
  else root.dataset.theme = preference;
  syncThemeColor(preference);
  listeners.forEach((listener) => listener());
}

function persist(preference: Preference) {
  try {
    if (preference === "system") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // Blocked storage: the pick still holds for this window.
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab changed the pick: follow it without easing.
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      applyPreference(parse(event.newValue), false);
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Light, Dark or System, remembered on this device like the business app. */
export function ThemeToggle() {
  const preference = useSyncExternalStore(
    subscribe,
    currentPreference,
    () => "system" as const,
  );

  useEffect(() => syncThemeColor(currentPreference()), []);

  return (
    <Segmented
      label={copy.theme.label}
      value={preference}
      options={options}
      size="sm"
      iconOnly
      className="w-auto"
      onChange={(next) => {
        persist(next);
        applyPreference(next, true);
      }}
    />
  );
}
