import type { Transition } from "motion/react";

export type MotionKind =
  "feedback" | "enter" | "exit" | "navigation" | "theme" | "loading";

// globals.css is the single numeric authority; this module only reads it.
const MOTION_TOKENS: Record<
  MotionKind,
  { duration: `--duration-${string}`; easing: `--ease-${string}` }
> = {
  feedback: { duration: "--duration-fast", easing: "--ease-out" },
  enter: { duration: "--duration-morph-open", easing: "--ease-morph" },
  exit: { duration: "--duration-morph-exit", easing: "--ease-morph" },
  navigation: { duration: "--duration-navigation", easing: "--ease-drawer" },
  theme: { duration: "--duration-theme", easing: "--ease-theme" },
  loading: { duration: "--duration-loading", easing: "--ease-linear" },
};

const VAR_ALIAS = /^var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)$/;

function readToken(view: CSSView, name: string, depth: number): string | null {
  if (depth > 4) return null;
  const raw = view
    .getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  if (!raw) return null;
  // Follow references when a style source returns an alias rather than its
  // resolved value, keeping CSS as the authority for both animation paths.
  const alias = VAR_ALIAS.exec(raw);
  if (!alias) return raw;
  const fallback = alias[2]?.trim() ?? null;
  return readToken(view, alias[1], depth + 1) ?? fallback;
}

type CSSView = {
  getComputedStyle: (
    element: Element,
  ) => Pick<CSSStyleDeclaration, "getPropertyValue">;
};

function token(name: string): string | null {
  if (typeof document === "undefined") return null;
  const view = document.defaultView;
  if (!view || typeof view.getComputedStyle !== "function") return null;
  return readToken(view, name, 0);
}

function parseDurationMs(value: string | null): number | null {
  if (!value) return null;
  const match = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(value);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;
  return match[2] === "s" ? amount * 1000 : amount;
}

type ParsedEasing = "linear" | [number, number, number, number];

function parseEasing(value: string | null): ParsedEasing | null {
  if (!value) return null;
  if (value === "linear") return "linear";
  const match =
    /^cubic-bezier\(\s*(-?(?:\d+|\.\d+)(?:\.\d+)?)\s*,\s*(-?(?:\d+|\.\d+)(?:\.\d+)?)\s*,\s*(-?(?:\d+|\.\d+)(?:\.\d+)?)\s*,\s*(-?(?:\d+|\.\d+)(?:\.\d+)?)\s*\)$/.exec(
      value,
    );
  if (!match) return null;
  const numbers = match.slice(1).map(Number);
  if (numbers.some((number) => !Number.isFinite(number))) return null;
  return [numbers[0], numbers[1], numbers[2], numbers[3]];
}

export interface MotionTiming {
  duration: number;
  easing: string;
}

export function getMotionTiming(kind: MotionKind): MotionTiming {
  const tokens = MOTION_TOKENS[kind];
  const duration = parseDurationMs(token(tokens.duration));
  const easing = token(tokens.easing);
  // Missing styles mean the render must not wait on an animation.
  if (duration === null || easing === null) {
    return { duration: 0, easing: "linear" };
  }
  return { duration, easing };
}

export function getMotionTransition(kind: MotionKind): Transition {
  const tokens = MOTION_TOKENS[kind];
  const duration = parseDurationMs(token(tokens.duration));
  const easing = parseEasing(token(tokens.easing));
  if (duration === null || easing === null) {
    return { duration: 0, ease: "linear" };
  }
  return { duration: duration / 1000, ease: easing };
}
