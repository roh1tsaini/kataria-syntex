/**
 * The app's one soft-keyboard state. The platform adapter (lib/platform-keyboard.ts)
 * reports, once per opening or closing, how much of the layout viewport the
 * keyboard will cover. This module owns that sample: it lays the page out for
 * the end state in one step, brings the focused field into view, and then
 * glides the page and its bottom bar there with transforms, so no frame of the
 * movement lays anything out. While a sheet or a popup holds the caret, the
 * page behind it does not move at all.
 */

import {
  subscribeKeyboardInset,
  type KeyboardInsetSample,
} from "@/lib/platform-keyboard";
import { getMotionTiming } from "@/ui/lib/motion";

type KeyboardInsetState = {
  /** Soft keyboard occlusion from layout viewport bottom in CSS px (0 when closed). */
  inset: number;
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

type SheetKeyboardAdjustment = {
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
  if (!pageHasKeyboard) return;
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
  // The scroll itself is instant, so fast field tapping never stacks one smooth
  // scroll on another; `glidePage` turns the step into a movement.
  scroller.scrollBy({ top: delta, behavior: "instant" });
}

// ── the page's own movement ──────────────────────────────────────────────────

/** True while the keyboard belongs to a field on the page. A sheet or a popup
 *  lifts itself, so the page it covers keeps its resting layout. */
let pageHasKeyboard = true;

/** Whose keyboard it is now. A caret that is nowhere for a moment (a sheet
 *  handing focus back to the button that opened it) changes nothing. */
function pageOwnsKeyboard(): boolean {
  const active = document.activeElement;
  if (!active) return pageHasKeyboard;
  if (active.closest(FLOATING_ISLAND_SELECTOR)) return false;
  return isEditableField(active) || pageHasKeyboard;
}

let glides: Animation[] = [];

/** The page's own part of the glide, still ahead of its resting place. */
let mainGlide: { animation: Animation; by: number } | null = null;

/** How far the page still is from where it will rest, in px. */
function glideOffset(): number {
  if (!mainGlide) return 0;
  const progress = mainGlide.animation.effect?.getComputedTiming().progress;
  return typeof progress === "number" ? mainGlide.by * (1 - progress) : 0;
}

/**
 * Where a field on the page comes to rest. A list that hangs from the field
 * places itself once against this and glides with the page, instead of chasing
 * a moving field one frame behind.
 */
export function restingRect(element: Element): DOMRect {
  const rect = element.getBoundingClientRect();
  const offset = element.closest(".shell-main") ? glideOffset() : 0;
  return offset === 0
    ? rect
    : new DOMRect(rect.x, rect.y - offset, rect.width, rect.height);
}

/** Keyboard height the browser's own visible viewport does not know about: all
 *  of it on Android, none of it on the web. A popup keeps clear of it. */
export function keyboardPastViewport(): number {
  const viewport = window.visualViewport;
  if (!viewport || state.inset <= 0) return 0;
  return Math.max(
    0,
    Math.round(viewport.offsetTop + viewport.height - state.visibleBottom),
  );
}

/** True while the page glides, when a rect shows a passing position. */
export function isKeyboardGliding(): boolean {
  return glides.length > 0;
}

function onScreen(selector: string): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(selector)) {
    if (
      element.getClientRects().length > 0 &&
      !element.closest(".shell-page-exit, [inert]")
    )
      return element;
  }
  return null;
}

/** Takes a list that hangs from a field along with the page, from wherever the
 *  page has got to. A list that opens on a resting page simply appears. */
export function joinGlide(list: HTMLElement | null): void {
  if (!list || !mainGlide) return;
  list.animate(
    [{ translate: `0 ${mainGlide.by}px` }, { translate: "0 0" }],
    getMotionTiming("keyboard"),
  ).currentTime = mainGlide.animation.currentTime;
}

let pressed = false;
const onPress = (event: Event) => {
  pressed = event.type === "pointerdown";
};
const PRESS_EVENTS = ["pointerdown", "pointerup", "pointercancel"] as const;

/**
 * Runs now, or once the pointer that is still down comes up. A page that moves
 * in the middle of a press lands the release on whatever came under it. A tap
 * has already ended by the time it opens anything. Returns the cancel.
 */
export function whenReleased(run: () => void): () => void {
  if (!pressed) {
    run();
    return () => {};
  }
  let frame = requestAnimationFrame(function wait() {
    if (pressed) frame = requestAnimationFrame(wait);
    else run();
  });
  return () => cancelAnimationFrame(frame);
}

/** The height of the last keyboard this device showed. Before the first one,
 *  a share of the screen that is close to every phone keyboard. */
let usualKeyboard = 0;
const FIRST_KEYBOARD_SHARE = 0.42;

/**
 * Brings a field high enough for its list to hang below it with the keyboard
 * up. It runs as the list opens, before the keyboard moves, so the list opens
 * on the side it stays on instead of flipping over the field a moment later.
 */
export function makeRoomBelow(field: HTMLElement, listHeight: number): void {
  const scroller = findScrollableAncestor(field);
  if (!scroller?.querySelector(":scope > .shell-main")) return;
  const rect = restingRect(field);
  const visible = state.keyboardOpen
    ? state.visibleBottom
    : window.innerHeight -
      (usualKeyboard || window.innerHeight * FIRST_KEYBOARD_SHARE);
  const missing = rect.bottom + listHeight - visible;
  // The field and its label stay clear of the page's top edge.
  const room =
    rect.top -
    scroller.getBoundingClientRect().top -
    topClearance(scroller) -
    rect.height;
  const by = Math.min(missing, room);
  if (by < 1) return;
  glidePage(() => scroller.scrollBy({ top: by, behavior: "instant" }));
}

/**
 * Applies one layout change and then plays the way there. The page and its
 * bottom bar are measured before and after, laid out once at the end state, and
 * moved from the old place with `translate`, which the compositor runs alone.
 * An interrupted glide starts from where it visibly is.
 */
function glidePage(change: () => void): void {
  const timing = getMotionTiming("keyboard");
  const main =
    timing.duration > 0 ? onScreen(".shell-scroll > .shell-main") : null;
  if (!main || typeof main.animate !== "function") {
    change();
    return;
  }
  const bar = onScreen('.work-page-actions[data-placement="footer"]');
  const mainFrom = main.getBoundingClientRect().top;
  const barFrom = bar?.getBoundingClientRect().bottom ?? 0;
  for (const glide of glides) glide.cancel();
  glides = [];
  mainGlide = null;
  change();
  const mainBy = mainFrom - main.getBoundingClientRect().top;
  const barBy = bar ? barFrom - bar.getBoundingClientRect().bottom : 0;
  const play = (element: HTMLElement, by: number) => {
    if (Math.abs(by) < 1) return null;
    const glide = element.animate(
      [{ translate: `0 ${by}px` }, { translate: "0 0" }],
      timing,
    );
    glides.push(glide);
    glide.onfinish = () => {
      glides = glides.filter((other) => other !== glide);
      if (mainGlide?.animation === glide) mainGlide = null;
      if (glides.length === 0) emit();
    };
    return glide;
  };
  const animation = play(main, mainBy);
  if (animation) {
    mainGlide = { animation, by: mainBy };
    joinGlide(onScreen('[data-slot="combobox-content"]'));
  }
  // The bar rides inside the page, so it only adds what the page does not move.
  if (bar) play(bar, main.contains(bar) ? barBy - mainBy : barBy);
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
 *  writes nothing: a root style write restyles every element under it. */
const written = new Map<string, string | null>();

function writeRoot(name: string, value: string | null): void {
  if ((written.get(name) ?? null) === value) return;
  written.set(name, value);
  const root = document.documentElement;
  if (!name.startsWith("--")) {
    if (value === null) root.removeAttribute(name);
    else root.setAttribute(name, value);
  } else if (value === null) root.style.removeProperty(name);
  else root.style.setProperty(name, value);
}

/** The bottom safe area with no keyboard showing. */
let restingBottom = 0;

type KeyboardRootEffect = {
  /** The keyboard height the page lays itself out for. */
  inset: number;
  /** `data-keyboard-open` value: "true" while open, null to remove it. */
  keyboardAttribute: "true" | null;
  /** Bottom safe-area override in px, or null to let env() answer. */
  bottomSafeArea: number | null;
};

/**
 * What one sample means for the page, kept pure so it is testable without a
 * DOM. The keyboard replaces the home-indicator strip while it shows, even when
 * the layout already shrank for it and the inset reads 0. A keyboard that
 * belongs to a sheet means nothing for the page.
 */
export function keyboardRootEffect(
  sample: KeyboardInsetSample,
  onPage: boolean,
  resting: number,
): KeyboardRootEffect {
  const open = onPage && isKeyboardOpen(sample);
  return {
    inset: open ? sample.inset : 0,
    keyboardAttribute: open ? "true" : null,
    bottomSafeArea: open ? 0 : sample.safeInsets ? resting : null,
  };
}

function isKeyboardOpen(sample: KeyboardInsetSample): boolean {
  return sample.keyboardOpen ?? sample.inset > 0;
}

function writePage(sample: KeyboardInsetSample): void {
  const effect = keyboardRootEffect(sample, pageHasKeyboard, restingBottom);
  writeRoot("--keyboard-inset", `${effect.inset}px`);
  writeRoot("data-keyboard-open", effect.keyboardAttribute);
  if (sample.safeInsets) {
    const { top, right, left } = sample.safeInsets;
    writeRoot("--safe-area-inset-top", `${top}px`);
    writeRoot("--safe-area-inset-right", `${right}px`);
    writeRoot("--safe-area-inset-left", `${left}px`);
  }
  writeRoot(
    "--safe-area-inset-bottom",
    effect.bottomSafeArea === null ? null : `${effect.bottomSafeArea}px`,
  );
  revealFocusedField(document.activeElement);
}

function applySample(sample: KeyboardInsetSample): void {
  const open = isKeyboardOpen(sample);
  if (
    lastSample &&
    lastSample.inset === sample.inset &&
    lastSample.visibleBottom === sample.visibleBottom &&
    lastSample.fixedBottom === sample.fixedBottom &&
    isKeyboardOpen(lastSample) === open &&
    sameSafeInsets(lastSample.safeInsets, sample.safeInsets)
  ) {
    return;
  }
  const previous = lastSample;
  lastSample = sample;
  state = {
    inset: sample.inset,
    visibleBottom: sample.visibleBottom,
    fixedBottom: sample.fixedBottom,
    keyboardOpen: open,
  };
  if (sample.inset > 0) usualKeyboard = sample.inset;
  if (!open && sample.safeInsets) restingBottom = sample.safeInsets.bottom;
  const wasOnPage = pageHasKeyboard;
  // A closed keyboard belongs to nobody, so the next one starts on the page.
  pageHasKeyboard = open ? pageOwnsKeyboard() : true;
  const wasOpen = previous !== null && isKeyboardOpen(previous) && wasOnPage;
  // Only the page's own keyboard moves the page. The first sample, a rotation
  // and a sheet's keyboard write their values with nothing to play.
  if (previous && (open ? pageHasKeyboard : wasOpen))
    glidePage(() => writePage(sample));
  else writePage(sample);
  emit();
}

/** Subscribes once and wires the shared keyboard state into the document: the
 *  `--keyboard-inset` and safe-area variables and the page-level nudge that keeps the focused field visible.
 *  Returns the teardown, which the app never calls: the subscription lives as
 *  long as the process. */
export function initKeyboardInset(): () => void {
  if (dispose) return dispose;
  const unsubscribe = subscribeKeyboardInset(applySample);
  const onFocusIn = () => {
    const sample = lastSample;
    if (!sample || !state.keyboardOpen) return;
    // The caret can move between the page and a sheet under an open keyboard.
    pageHasKeyboard = pageOwnsKeyboard();
    glidePage(() => writePage(sample));
  };
  document.addEventListener("focusin", onFocusIn);
  for (const type of PRESS_EVENTS)
    window.addEventListener(type, onPress, { capture: true, passive: true });
  dispose = () => {
    unsubscribe();
    document.removeEventListener("focusin", onFocusIn);
    for (const type of PRESS_EVENTS)
      window.removeEventListener(type, onPress, { capture: true });
    for (const name of written.keys()) writeRoot(name, null);
    lastSample = null;
    pageHasKeyboard = true;
  };
  return dispose;
}
