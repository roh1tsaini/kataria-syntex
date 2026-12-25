import { useEffect, useState } from "react";

type MotionKind =
  | "feedback"
  | "enter"
  | "exit"
  | "navigation"
  | "theme"
  | "loading"
  | "sheet"
  | "spring";

// globals.css is the single numeric authority; this module only reads it.
// Every curve below is the Wave 1 alias of one of the four motion tokens:
// `--ease-morph` is `--ease-surface`, `--ease-out` is `--ease-feedback`, so a
// caller asks for the step it wants and never repeats a cubic-bezier.
const MOTION_TOKENS: Record<
  MotionKind,
  { duration: `--duration-${string}`; easing: `--ease-${string}` }
> = {
  feedback: { duration: "--duration-fast", easing: "--ease-out" },
  enter: { duration: "--duration-morph-open", easing: "--ease-morph" },
  // Leaving is not arriving backwards: every exit takes the exit curve, so a
  // closing layer accelerates away instead of easing in like an entrance.
  exit: { duration: "--duration-morph-exit", easing: "--ease-exit" },
  navigation: { duration: "--duration-navigation", easing: "--ease-drawer" },
  theme: { duration: "--duration-theme", easing: "--ease-theme" },
  loading: { duration: "--duration-loading", easing: "--ease-linear" },
  // A sheet leaves on its own longer step and the crisp exit curve, so a tall
  // island clears the screen before the portal unmounts.
  sheet: { duration: "--duration-sheet-exit", easing: "--ease-exit" },
  // The one tactile overshoot: a sliding indicator and a tiny pill land on
  // their resting box instead of merely arriving at it.
  spring: { duration: "--duration-morph-open", easing: "--ease-spring" },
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
  // The production CSS minifier rewrites `200ms` to `.2s`, so a leading dot
  // is a normal token value and not only a hand-written one.
  const match = /^(\d*\.?\d+)(ms|s)$/.exec(value);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;
  return match[2] === "s" ? amount * 1000 : amount;
}

interface MotionTiming {
  duration: number;
  easing: string;
}

let cachedMatchMediaFn: typeof window.matchMedia | null = null;
let cachedReducedMotionList: MediaQueryList | null = null;

/**
 * The one `prefers-reduced-motion` MediaQueryList for the session.
 * `matchMedia` allocates a fresh list per call, and animation, scroll and
 * keydown paths ask this question many times per interaction. The cache is
 * keyed on the `matchMedia` function itself: in production that reference
 * never changes, so a lookup is one comparison and no allocation, while a
 * host that swaps `matchMedia` gets a fresh list. `null` means the host has no
 * `matchMedia` at all.
 */
export function reducedMotionList(): MediaQueryList | null {
  const matchMedia =
    typeof window === "undefined" || typeof window.matchMedia !== "function"
      ? null
      : window.matchMedia;
  if (matchMedia !== cachedMatchMediaFn) {
    cachedMatchMediaFn = matchMedia;
    cachedReducedMotionList = matchMedia
      ? matchMedia("(prefers-reduced-motion: reduce)")
      : null;
  }
  return cachedReducedMotionList;
}

function prefersReducedMotion(): boolean {
  return reducedMotionList()?.matches ?? false;
}

// Resolved token numbers, kept per kind because the tokens only change with
// the root element's appearance attributes. Reduced motion is not cached: it
// is checked live on every call.
const timingCache = new Map<MotionKind, MotionTiming>();
let cacheObserver: MutationObserver | null = null;

/** Root attributes the motion tokens resolve from. */
const THEME_ATTRIBUTES = ["class", "data-skin", "data-contrast"];

/**
 * Watches the root element's appearance attributes once, so a skin or
 * contrast change re-reads the tokens instead of serving a stale timing.
 */
function watchThemeAttributes() {
  if (cacheObserver || typeof MutationObserver !== "function") return;
  const root =
    typeof document === "undefined" ? null : document.documentElement;
  if (!root) return;
  const observer = new MutationObserver(() => timingCache.clear());
  try {
    observer.observe(root, {
      attributes: true,
      attributeFilter: THEME_ATTRIBUTES,
    });
  } catch {
    // A root without real attributes (a test stub) stays unwatched.
    return;
  }
  cacheObserver = observer;
}

function readTiming(kind: MotionKind): MotionTiming {
  watchThemeAttributes();
  const cached = timingCache.get(kind);
  if (cached) return cached;
  const tokens = MOTION_TOKENS[kind];
  const duration = parseDurationMs(token(tokens.duration));
  const easing = token(tokens.easing);
  // Missing styles mean the render must not wait on an animation, and they are
  // not worth remembering: the next call reads again.
  if (duration === null || easing === null) {
    return { duration: 0, easing: "linear" };
  }
  const timing = { duration, easing };
  timingCache.set(kind, timing);
  return timing;
}

export function getMotionTiming(kind: MotionKind): MotionTiming {
  // Reduced motion removes motion at its source, so a consumer that forgets
  // its own check still cannot start a decorative animation.
  return prefersReducedMotion()
    ? { duration: 0, easing: "linear" }
    : readTiming(kind);
}

/**
 * Token timing for the one motion reduced motion keeps: a notice's in-place
 * opacity crossfade, which has no travel to remove and still has to say that a
 * message arrived.
 */
export function getCrossfadeTiming(kind: MotionKind): MotionTiming {
  return readTiming(kind);
}

export function getLoadingSkeletonDelay(): number {
  return parseDurationMs(token("--delay-loading-skeleton")) ?? 0;
}

/**
 * Covers the frame between a CSS exit transition ending and React removing
 * the element, so a timed handoff never unmounts mid-transition.
 */
export const EXIT_SETTLE_SLACK_MS = 50;

/**
 * Tracks live changes to `prefers-reduced-motion` media query.
 */
export function useLiveReducedMotion(): boolean {
  const [matches, setMatches] = useState(
    () => reducedMotionList()?.matches ?? false,
  );

  useEffect(() => {
    const query = reducedMotionList();
    if (!query) return;
    const onChange = (event: MediaQueryListEvent) => {
      setMatches(event.matches);
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  return matches;
}

export type TransitionLocation = {
  pathname: string;
  layerKey: string;
  depth: number;
};

/**
 * Task parts that open a dialog or sheet over the register instead of a page
 * layer. The masters register opens its add and edit form as a sheet with
 * `form` or `form:<id>`; the form is not a page of its own, so opening or
 * closing it must never push or pop the page frame. Every other register's
 * task parts (`new`, `detail:`, `edit:`, `view:`, `series`, `draft:`) stay
 * page layers.
 */
function isOverlayTaskPart(pathname: string, part: string): boolean {
  if (pathname !== "/masters") return false;
  return part === "form" || part.startsWith("form:");
}

/** The task stack with overlay-only parts removed, so they never count as page layers. */
function pageTask(pathname: string, task: string): string {
  if (!task || pathname !== "/masters") return task;
  return task
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "" && !isOverlayTaskPart(pathname, part))
    .join(",");
}

function parseTransitionLocationFallback(href: string): TransitionLocation {
  const url = new URL(href, "http://localhost");
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const task = pageTask(pathname, url.searchParams.get("task")?.trim() ?? "");
  const entry = url.searchParams.get("entry")?.trim() ?? "";
  const section =
    pathname === "/settings"
      ? (url.searchParams.get("section")?.trim() ?? "")
      : "";
  const taskDepth = task
    ? task.split(",").filter(Boolean).length
    : entry
      ? 1
      : 0;
  const depth = taskDepth + (section ? 1 : 0);
  return {
    pathname,
    layerKey: `${pathname}|s=${section}|t=${task || entry}`,
    depth,
  };
}

function isPlainAsciiPath(path: string): boolean {
  for (let i = 0; i < path.length; i += 1) {
    const code = path.charCodeAt(i);
    if (code <= 32 || code >= 127) return false;
    // Characters that URL() normalizes or percent-encodes fall back to URL semantics.
    if (
      code === 34 ||
      code === 37 ||
      code === 60 ||
      code === 62 ||
      code === 96 ||
      code === 123 ||
      code === 125
    ) {
      return false;
    }
  }
  return true;
}

function decodeQueryValue(raw: string): string {
  const normalized = raw.includes("+") ? raw.replaceAll("+", " ") : raw;
  return normalized.includes("%") ? decodeURIComponent(normalized) : normalized;
}

function countTaskLayers(task: string, entry: string): number {
  if (!task) return entry ? 1 : 0;
  let count = 0;
  let start = 0;
  for (let i = 0; i <= task.length; i += 1) {
    if (i === task.length || task.charCodeAt(i) === 44) {
      if (i > start) count += 1;
      start = i + 1;
    }
  }
  return count;
}

/**
 * Parses a shell href into the layers a page transition cares about: the
 * route, the open task/entry/section layer and its depth. `?task=` holds a
 * comma-separated stack of task ids, `?entry=` is one layer, and Settings
 * adds `?section=` as its own layer; on other routes `?section=` is an
 * ordinary query parameter. Floating overlays that mirror their state in the
 * URL use `?sheet=` instead (`work-layers.ts`): it is outside the page-layer
 * parameters, so opening or closing a sheet never changes the depth and never
 * runs a push, pop or any other transition behind it. The masters form task
 * parts (`form` and `form:<id>`) open the master form sheet over the register,
 * so they are filtered out of the page layers the same way.
 */
export function parseTransitionLocation(href: string): TransitionLocation {
  if (
    href.charCodeAt(0) === 47 &&
    href.charCodeAt(1) !== 47 &&
    !href.includes("\\")
  ) {
    const hashIdx = href.indexOf("#");
    const withoutHash = hashIdx === -1 ? href : href.slice(0, hashIdx);
    const queryIdx = withoutHash.indexOf("?");
    const rawPath =
      queryIdx === -1 ? withoutHash : withoutHash.slice(0, queryIdx);
    if (!rawPath.includes("/.") && isPlainAsciiPath(rawPath)) {
      let pathEnd = rawPath.length;
      while (pathEnd > 1 && rawPath.charCodeAt(pathEnd - 1) === 47) {
        pathEnd -= 1;
      }
      const pathname =
        pathEnd === rawPath.length ? rawPath : rawPath.slice(0, pathEnd);
      const rawQuery = queryIdx === -1 ? "" : withoutHash.slice(queryIdx + 1);
      if (/[\t\r\n]/.test(rawQuery)) {
        return parseTransitionLocationFallback(href);
      }
      if (rawQuery.length === 0) {
        return {
          pathname,
          layerKey: `${pathname}|s=|t=`,
          depth: 0,
        };
      }
      try {
        const needSection = pathname === "/settings";
        let task = "";
        let entry = "";
        let section = "";
        let seenTask = false;
        let seenEntry = false;
        let seenSection = false;
        let pos = 0;
        while (pos <= rawQuery.length) {
          const amp = rawQuery.indexOf("&", pos);
          const end = amp === -1 ? rawQuery.length : amp;
          if (end > pos) {
            const eq = rawQuery.indexOf("=", pos);
            const keyEnd = eq === -1 || eq > end ? end : eq;
            const rawKey = rawQuery.slice(pos, keyEnd);
            if (rawKey.includes("%") || rawKey.includes("+")) {
              return parseTransitionLocationFallback(href);
            }
            if (rawKey === "task" && !seenTask) {
              seenTask = true;
              if (eq !== -1 && eq < end) {
                task = decodeQueryValue(rawQuery.slice(eq + 1, end)).trim();
              }
            } else if (rawKey === "entry" && !seenEntry) {
              seenEntry = true;
              if (eq !== -1 && eq < end) {
                entry = decodeQueryValue(rawQuery.slice(eq + 1, end)).trim();
              }
            } else if (needSection && rawKey === "section" && !seenSection) {
              seenSection = true;
              if (eq !== -1 && eq < end) {
                section = decodeQueryValue(rawQuery.slice(eq + 1, end)).trim();
              }
            }
            if (seenTask && seenEntry && (!needSection || seenSection)) {
              break;
            }
          }
          if (amp === -1) break;
          pos = amp + 1;
        }
        const layers = pageTask(pathname, task);
        const depth = countTaskLayers(layers, entry) + (section ? 1 : 0);
        return {
          pathname,
          layerKey: `${pathname}|s=${section}|t=${layers || entry}`,
          depth,
        };
      } catch {
        // Malformed percent-encoding falls back to URLSearchParams semantics.
      }
    }
  }
  return parseTransitionLocationFallback(href);
}

/** A planned page transition: an instant swap, a size morph or a phone slide. */
export type PageTransitionPlan = {
  kind: "instant" | "push" | "pop" | "morph";
  resetScroll: boolean;
};

/**
 * Plans the transition between two shell hrefs, purely from the layer each
 * one opens:
 * - Same layer (`null`): the same page stays; nothing animates.
 * - Wide route change: a size morph with a scroll reset. The incoming page
 *   paints at full opacity while the outgoing page crossfades and a bounded
 *   height difference glides. Large pages skip the clone.
 * - Phone route change: an instant swap with a scroll reset.
 * - Wide `?task=`/`?section=` change: an instant swap without a scroll
 *   reset, so task opens and closes feel crisp and the page frame never
 *   drops below full opacity. A transformed page frame would also become the
 *   containing block for every fixed layer inside it, and a fade from
 *   transparent would show a blank frame, so a page push slides on phone and
 *   on wide a task layer appears at once while a route change uses the morph.
 * - Phone `?task=`/`?section=` depth change: directional `push` and `pop`
 *   slides. A same-depth change swaps instantly.
 * - Reduced motion: always an instant swap.
 */
export function planPageTransition(
  prevHref: string,
  nextHref: string,
  options: { phone: boolean; reduced: boolean },
): PageTransitionPlan | null {
  const prev = parseTransitionLocation(prevHref);
  const next = parseTransitionLocation(nextHref);
  if (prev.layerKey === next.layerKey) return null;
  if (prev.pathname !== next.pathname) {
    if (!options.phone && !options.reduced) {
      return { kind: "morph", resetScroll: true };
    }
    return { kind: "instant", resetScroll: true };
  }
  if (options.reduced) return { kind: "instant", resetScroll: false };
  if (options.phone) {
    if (next.depth > prev.depth) {
      return { kind: "push", resetScroll: false };
    }
    if (next.depth < prev.depth) {
      return { kind: "pop", resetScroll: false };
    }
    return { kind: "instant", resetScroll: false };
  }
  return { kind: "instant", resetScroll: false };
}
