/**
 * The app's one soft-keyboard state. The platform adapter (lib/platform.ts)
 * reports how much of the layout viewport the keyboard covers; this module
 * owns that sample: it writes the `--keyboard-inset` and safe-area variables
 * on the root, nudges page scrollers so the focused field stays visible, and
 * serves the state to sheets and inputs through one subscription.
 */

import { useSyncExternalStore } from "react";
import {
  subscribeKeyboardInset,
  type KeyboardInsetSample,
} from "@/lib/platform";

export type KeyboardInsetState = {
  /** Soft keyboard occlusion from layout viewport bottom in CSS px (0 when closed). */
  inset: number;
  /** True when the platform already drives per-frame keyboard animation (Android API 30+). */
  animated: boolean;
  /** Bottom of the visible viewport in layout-viewport CSS px (accounts for visualViewport.offsetTop on web and native IME on Android). */
  visibleBottom: number;
  /** Bottom of the fixed containing block in layout CSS px. */
  fixedBottom: number;
  /** True while the soft keyboard is open, even when the layout already
   *  shrank for it and `inset` reads 0. */
  keyboardOpen: boolean;
};

// ── shared store ─────────────────────────────────────────────────────────────

const listeners = new Set<() => void>();

let state: KeyboardInsetState = {
  inset: 0,
  animated: false,
  visibleBottom: typeof window !== "undefined" ? window.innerHeight : 0,
  fixedBottom: typeof window !== "undefined" ? window.innerHeight : 0,
  keyboardOpen: false,
};

/** Last applied host sample: identical samples never re-run the DOM work. */
let lastSample: KeyboardInsetSample | null = null;
let dispose: (() => void) | null = null;

export function getKeyboardInsetState(): KeyboardInsetState {
  return state;
}

export function subscribeKeyboardInsetState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit() {
  for (const listener of listeners) listener();
}

export function useKeyboardInset(): KeyboardInsetState {
  return useSyncExternalStore(
    subscribeKeyboardInsetState,
    getKeyboardInsetState,
    getKeyboardInsetState,
  );
}

// ── minimal sheet lift math (pure, no DOM reads) ─────────────────────────────

export type SheetKeyboardAdjustmentInput = {
  fieldBottom: number;
  visibleBottom: number;
  clearance: number;
  maxScrollable: number;
  sheetTop: number;
  minSheetTop: number;
  currentLift: number;
};

export type SheetKeyboardAdjustment = {
  /** Positive pixels to scroll the sheet's inner scroller downward to reveal the field. */
  scrollDelta: number;
  /** Target sheet lift in CSS px (>= 0, clamped so sheetTop never crosses minSheetTop). */
  nextLift: number;
};

export function computeSheetKeyboardAdjustment(
  input: SheetKeyboardAdjustmentInput,
): SheetKeyboardAdjustment {
  const limit = input.visibleBottom - input.clearance;
  const deficit = Math.round(input.fieldBottom - limit);
  // `sheetTop` is the current visual top and already reflects `currentLift`,
  // so the resting top is sheetTop + currentLift and this is the room the
  // sheet may still rise without crossing minSheetTop.
  const maxSafeLift = Math.max(
    0,
    Math.round(input.sheetTop + input.currentLift - input.minSheetTop),
  );
  if (deficit > 0) {
    // The focused field sits under the keyboard: first absorb into the
    // sheet's own scroller, then lift what scrolling cannot reach.
    const scrollDelta = Math.min(
      deficit,
      Math.max(0, Math.round(input.maxScrollable)),
    );
    const remaining = deficit - scrollDelta;
    const nextLift = Math.min(
      maxSafeLift,
      Math.max(0, Math.round(input.currentLift + remaining)),
    );
    return { scrollDelta, nextLift };
  }
  if (input.currentLift <= 0) return { scrollDelta: 0, nextLift: 0 };
  // The field is already clear of the keyboard: relax the lift back toward
  // rest by as much headroom as the field has above the limit, so moving
  // focus up never leaves the sheet stuck at its raised position.
  const headroom = -deficit;
  const nextLift = Math.max(
    0,
    Math.round(input.currentLift - Math.min(input.currentLift, headroom)),
  );
  return { scrollDelta: 0, nextLift };
}

// ── page-level field reveal ───────────────────────────────────────────────────

/** Breathing room between the focused field and the keyboard (or the pinned
 *  save bar): the `--space-3` step of the design scale. */
const FIELD_CLEARANCE = 12;

/** Fields inside floating islands are lifted by the island's own keyboard
 *  handling, so the page nudge never moves their scroller. */
const FLOATING_ISLAND_SELECTOR =
  '[data-slot="dialog-content"], [data-slot="field-action-sheet-content"], [data-slot="alert-dialog-content"]';

/**
 * The phone's Search page bar is fixed to the bottom edge and lifts itself
 * above `--keyboard-inset`, so the field inside it never asks the page behind
 * it to scroll.
 */
const FLOATING_SEARCH_BAR_SELECTOR = ".phone-search-bar";

/** True when the focused field sits in one of the floating search bars. */
export function isFloatingSearchField(field: Element): boolean {
  return field.closest(FLOATING_SEARCH_BAR_SELECTOR) !== null;
}

function isEditableField(element: Element): element is HTMLElement {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLElement && element.isContentEditable)
  );
}

/** The nearest scroller that can reveal the field: the page scroller, the
 *  phone search results list, or any ancestor that actually scrolls. */
function findScrollableAncestor(field: HTMLElement): HTMLElement | null {
  let element: HTMLElement | null = field.parentElement;
  while (element) {
    if (
      element.classList.contains("shell-scroll") ||
      element.classList.contains("phone-search-results")
    ) {
      return element;
    }
    const overflowY = window.getComputedStyle(element).overflowY;
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      element.scrollHeight > element.clientHeight
    ) {
      return element;
    }
    element = element.parentElement;
  }
  // Window-scrolled pages keep their scroller on the document, so they get
  // the minimal focus reveal too.
  const scrolling = document.scrollingElement;
  return scrolling instanceof HTMLElement &&
    scrolling.scrollHeight > scrolling.clientHeight
    ? scrolling
    : null;
}

/** The phone save bar pins above the keyboard inside the same scroller, so the
 *  field must clear the bar, not just the keyboard's top edge. */
function bottomClearance(scroller: HTMLElement): number {
  const bar = scroller.querySelector(".work-page-actions");
  if (!(bar instanceof HTMLElement)) return FIELD_CLEARANCE;
  const rect = bar.getBoundingClientRect();
  const pinned = rect.bottom >= state.visibleBottom - 1;
  return (pinned ? rect.height : 0) + FIELD_CLEARANCE;
}

/** The line content keeps clear of at the scroller's top: the floating
 *  phone header, drawn by the scroller's own scroll-padding-top. */
function topClearance(scroller: HTMLElement): number {
  const px = Number.parseFloat(
    window.getComputedStyle(scroller).scrollPaddingTop,
  );
  return Number.isFinite(px) ? px : 0;
}

/** Nudges the field's scroller the minimum distance that brings the focused
 *  field clear of the keyboard and the pinned save bar. */
function revealFocusedField(field: Element | null): void {
  // A closed keyboard means nothing to reveal; desktop never scrolls for
  // focus. An open keyboard whose layout already shrank still counts: the
  // field has to clear the pinned save bar inside the shorter viewport.
  if (!state.keyboardOpen || !field || !isEditableField(field)) return;
  if (field.closest(FLOATING_ISLAND_SELECTOR)) return;
  if (isFloatingSearchField(field)) return;
  const scroller = findScrollableAncestor(field);
  if (!scroller) return;
  const rect = field.getBoundingClientRect();
  const limit = state.visibleBottom - bottomClearance(scroller);
  const top = topClearance(scroller);
  let delta = 0;
  if (rect.bottom > limit) delta = rect.bottom - limit;
  else if (rect.top < top) delta = rect.top - top;
  if (delta === 0) return;
  // The reveal is instant, not smooth: a smooth scroll takes ~300ms, and fast
  // field tapping starts a second one on top of the first, so the page drifts
  // while the caret stays put. An instant nearest nudge lands on one frame and
  // the scroller's own `scroll-padding-block` keeps the line clear of the
  // floating header, so the field never jumps under the bar either.
  scroller.scrollBy({ top: delta, behavior: "instant" });
}

// ── boot wiring ──────────────────────────────────────────────────────────────

function sameSafeInsets(
  a: KeyboardInsetSample["safeInsets"],
  b: KeyboardInsetSample["safeInsets"],
): boolean {
  if (!a || !b) return a === b;
  return (
    a.top === b.top &&
    a.right === b.right &&
    a.bottom === b.bottom &&
    a.left === b.left
  );
}

/** What the root element currently carries, so a sample that changes nothing
 *  writes nothing: a root style write invalidates every surface keyed on it. */
type RootState = {
  inset: number | null;
  top: number | null;
  right: number | null;
  bottom: number | null;
  left: number | null;
  /** True for the `data-keyboard-animated` flag, false for its absence. */
  animated: boolean | null;
  /** True for the `data-keyboard-open` flag, false for its absence. */
  keyboardOpen: boolean | null;
};

const NOT_WRITTEN: RootState = {
  inset: null,
  top: null,
  right: null,
  bottom: null,
  left: null,
  animated: null,
  keyboardOpen: null,
};

let rootState: RootState = { ...NOT_WRITTEN };

/** The pending focus reveal, coalesced across IME animation frames: many
 *  progress samples share one nudge. */
let revealFrame = 0;

function cancelReveal(): void {
  if (revealFrame === 0) return;
  cancelAnimationFrame(revealFrame);
  revealFrame = 0;
}

function scheduleReveal(): void {
  if (revealFrame !== 0) return;
  revealFrame = requestAnimationFrame(() => {
    revealFrame = 0;
    revealFocusedField(document.activeElement);
  });
}

export type KeyboardRootEffect = {
  keyboardOpen: boolean;
  /** `data-keyboard-open` value: "true" while open, null to remove it. */
  keyboardAttribute: "true" | null;
  /** Bottom safe-area override: a number, null to drop it, undefined when
   *  the host reports native safe areas that stay untouched. */
  bottomSafeArea: number | null | undefined;
};

/**
 * One sample's root effect, kept pure so the open flag and the bottom
 * safe-area handover are testable without a DOM. The keyboard replaces the
 * home-indicator strip while it shows, even when the layout already shrank
 * for it and the inset reads 0.
 */
export function keyboardRootEffect(
  sample: KeyboardInsetSample,
): KeyboardRootEffect {
  const keyboardOpen = sample.keyboardOpen ?? sample.inset > 0;
  return {
    keyboardOpen,
    keyboardAttribute: keyboardOpen ? "true" : null,
    bottomSafeArea: sample.safeInsets ? undefined : keyboardOpen ? 0 : null,
  };
}

function applySample(sample: KeyboardInsetSample): void {
  const effect = keyboardRootEffect(sample);
  if (
    lastSample &&
    lastSample.inset === sample.inset &&
    lastSample.animated === sample.animated &&
    lastSample.visibleBottom === sample.visibleBottom &&
    lastSample.fixedBottom === sample.fixedBottom &&
    (lastSample.keyboardOpen ?? lastSample.inset > 0) === effect.keyboardOpen &&
    sameSafeInsets(lastSample.safeInsets, sample.safeInsets)
  ) {
    return;
  }
  lastSample = sample;
  const previousInset = state.inset;
  const previousVisibleBottom = state.visibleBottom;
  const previousKeyboardOpen = state.keyboardOpen;
  state = {
    inset: sample.inset,
    animated: sample.animated,
    visibleBottom: sample.visibleBottom,
    fixedBottom: sample.fixedBottom,
    keyboardOpen: effect.keyboardOpen,
  };
  const root = document.documentElement;
  const next: RootState = { ...rootState };
  if (next.inset !== sample.inset) {
    next.inset = sample.inset;
    root.style.setProperty("--keyboard-inset", `${sample.inset}px`);
  }
  // Keyboard-following surfaces transition with the inset only where the
  // platform does not animate it frame by frame already.
  if (next.animated !== sample.animated) {
    next.animated = sample.animated;
    if (sample.animated) root.removeAttribute("data-keyboard-animated");
    else root.setAttribute("data-keyboard-animated", "false");
  }
  if (next.keyboardOpen !== effect.keyboardOpen) {
    next.keyboardOpen = effect.keyboardOpen;
    if (effect.keyboardAttribute) {
      root.setAttribute("data-keyboard-open", effect.keyboardAttribute);
    } else {
      root.removeAttribute("data-keyboard-open");
    }
  }
  if (sample.safeInsets) {
    for (const [name, value] of [
      ["top", sample.safeInsets.top],
      ["right", sample.safeInsets.right],
      ["bottom", sample.safeInsets.bottom],
      ["left", sample.safeInsets.left],
    ] as const) {
      if (next[name] === value) continue;
      next[name] = value;
      root.style.setProperty(`--safe-area-inset-${name}`, `${value}px`);
    }
  } else if (effect.bottomSafeArea === 0) {
    if (next.bottom !== 0) {
      next.bottom = 0;
      root.style.setProperty("--safe-area-inset-bottom", "0px");
    }
  } else if (next.bottom !== null) {
    // Drop the inline override so env(safe-area-inset-bottom) resumes.
    next.bottom = null;
    root.style.removeProperty("--safe-area-inset-bottom");
  }
  rootState = next;
  emit();
  // A growing keyboard, a newly opened one, or a keyboard moving further up
  // all progressively cover the field focus just moved to.
  if (
    sample.inset > previousInset ||
    (effect.keyboardOpen && !previousKeyboardOpen) ||
    (effect.keyboardOpen && sample.visibleBottom < previousVisibleBottom)
  ) {
    scheduleReveal();
  } else if (!effect.keyboardOpen) {
    cancelReveal();
  }
}

/** Subscribes once and wires the shared keyboard state into the document: the
 *  `--keyboard-inset` and safe-area variables, the animation flag sheet CSS
 *  keys off, and the page-level nudge that keeps the focused field visible.
 *  Returns the teardown, which the app never calls: the subscription lives as
 *  long as the process. */
export function initKeyboardInset(): () => void {
  if (dispose) return dispose;
  const unsubscribe = subscribeKeyboardInset(applySample);
  const onFocusIn = (event: FocusEvent) => {
    if (event.target instanceof Element) revealFocusedField(event.target);
  };
  document.addEventListener("focusin", onFocusIn);
  dispose = () => {
    unsubscribe();
    document.removeEventListener("focusin", onFocusIn);
    const style = document.documentElement.style;
    style.removeProperty("--keyboard-inset");
    document.documentElement.removeAttribute("data-keyboard-animated");
    document.documentElement.removeAttribute("data-keyboard-open");
    style.removeProperty("--safe-area-inset-top");
    style.removeProperty("--safe-area-inset-right");
    style.removeProperty("--safe-area-inset-bottom");
    style.removeProperty("--safe-area-inset-left");
    lastSample = null;
    rootState = { ...NOT_WRITTEN };
    cancelReveal();
  };
  return dispose;
}
