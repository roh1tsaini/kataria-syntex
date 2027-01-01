/**
 * Soft keyboard occlusion for the shell adapter (`platform.ts`). Android reads
 * the native KeyboardInsets plugin; web and desktop read the visual viewport.
 */
import { androidPlugin, detectHost, nativeListener } from "./platform";

/** One keyboard observation from the host: how much of the layout viewport
 *  the soft keyboard covers once it settles, and where the visible area ends
 *  in layout viewport CSS px. Android also reports the system bar safe areas. */
export type KeyboardInsetSample = {
  inset: number;
  visibleBottom: number;
  /** Bottom of the real fixed containing block in layout CSS px. */
  fixedBottom: number;
  /** True while the keyboard is open, even when the layout already shrank
   *  for it and `inset` reads 0. */
  keyboardOpen?: boolean;
  safeInsets?: { top: number; right: number; bottom: number; left: number };
};

/** The state KeyboardInsetsPlugin (apps/android) reports: the IME occlusion
 *  plus the safe areas, in CSS px. */
type KeyboardInsetsState = {
  inset: number;
  /** API 30+: the WebView keeps its full height under the keyboard. */
  animated: boolean;
  safeTop: number;
  safeRight: number;
  safeBottom: number;
  safeLeft: number;
};

const keyboardInsets = androidPlugin<{
  get(): Promise<KeyboardInsetsState>;
  addListener(
    event: "inset",
    listener: (state: KeyboardInsetsState) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}>("KeyboardInsets");

/** A soft keyboard never shrinks the layout viewport by less than this: it
 *  clears combined browser chrome (Brave's URL bar plus bottom toolbar reach
 *  about 104px) and stays well below every phone keyboard. */
const KEYBOARD_RESIZE_MIN_PX = 120;

/** One web keyboard observation, resolved without touching the DOM so the
 *  layout-resize rule stays unit-testable. */
type WebKeyboardInput = {
  /** The visual viewport, or null where the engine has none. */
  viewport: { height: number; offsetTop: number; scale: number } | null;
  /** Bottom of the real fixed containing block, read from the probe. */
  fixedBottom: number;
  /** Layout bottom recorded while no editable was focused. */
  baselineFixedBottom: number;
  /** Window width recorded with the baseline. */
  baselineWidth: number;
  innerWidth: number;
  editableFocused: boolean;
  /** A phone-width or touch-first context: only there can a layout shrink be
   *  the soft keyboard, never a dragged desktop window or browser chrome. */
  touchOrPhone: boolean;
  /** True while a width change landed under an open keyboard: the layout is
   *  mid-transition, so the keyboard stays reported open until it settles. */
  layoutKeyboardLatch?: boolean;
};

/**
 * Resolves one web keyboard observation.
 *
 * A browser may resize the layout viewport for the keyboard
 * (`interactive-widget=resizes-content`) instead of only the visual one.
 * Then every fixed bottom surface already sits above the keys, and the
 * visual viewport can still subtract browser chrome the keyboard hid
 * (Brave's bottom toolbar, bug 60074), so trusting it would add a phantom
 * gap. A layout that shrank by a keyboard-sized amount under an editable
 * focus reports an open keyboard with a zero inset instead.
 *
 * Only a phone-width or touch context takes that branch: on a wide desktop
 * window, dragging the window shorter under a focused field is not a
 * keyboard. While `layoutKeyboardLatch` holds (a width change under an open
 * keyboard), the geometry is mid-transition, so the keyboard stays open and
 * the visual viewport answers the inset.
 */
export function resolveWebKeyboard(input: WebKeyboardInput) {
  const { viewport, fixedBottom } = input;
  const latched = input.layoutKeyboardLatch === true;
  const layoutResized =
    !latched &&
    input.editableFocused &&
    input.touchOrPhone &&
    input.baselineWidth === input.innerWidth &&
    input.baselineFixedBottom - fixedBottom >= KEYBOARD_RESIZE_MIN_PX &&
    (!viewport || viewport.scale <= 1.01);
  if (layoutResized) {
    return {
      inset: 0,
      visibleBottom: fixedBottom,
      keyboardOpen: true,
      layoutResized: true,
    };
  }
  if (!viewport || viewport.scale > 1.01) {
    return {
      inset: 0,
      visibleBottom: fixedBottom,
      keyboardOpen: latched,
      layoutResized: false,
    };
  }
  const visibleBottom = Math.round(viewport.offsetTop + viewport.height);
  const inset = Math.max(0, Math.round(fixedBottom - visibleBottom));
  return {
    inset,
    visibleBottom,
    keyboardOpen: latched || inset > 0,
    layoutResized: false,
  };
}

/** One web baseline observation: the listener's carried state plus the
 *  current geometry. */
type WebKeyboardBaselineInput = {
  fixedBottom: number;
  innerWidth: number;
  editableFocused: boolean;
  /** The keyboard was open on the previous sample. */
  keyboardWasOpen: boolean;
  baselineFixedBottom: number;
  baselineWidth: number;
  /** Bottom recorded when a width change landed under an open keyboard. */
  latchedFixedBottom: number | null;
};

/**
 * Folds one observation into the web keyboard baseline.
 *
 * A width change under an open keyboard (rotation, split screen) leaves the
 * layout mid-transition: adopting its shrunken bottom would make every later
 * sample read the keyboard as closed, so the old baseline is kept and the
 * keyboard stays latched open until focus leaves or the layout grows back by
 * a keyboard's minimum. While no keyboard is open the baseline simply
 * follows the window in both directions, so an idle desktop resize never
 * leaves a stale tall value behind.
 */
export function trackWebKeyboardBaseline(input: WebKeyboardBaselineInput) {
  let baselineFixedBottom = input.baselineFixedBottom;
  let latchedFixedBottom = input.latchedFixedBottom;
  if (input.innerWidth !== input.baselineWidth) {
    if (input.editableFocused && input.keyboardWasOpen) {
      latchedFixedBottom = input.fixedBottom;
    } else {
      latchedFixedBottom = null;
      baselineFixedBottom = input.fixedBottom;
    }
  }
  if (latchedFixedBottom !== null) {
    if (
      !input.editableFocused ||
      input.fixedBottom - latchedFixedBottom >= KEYBOARD_RESIZE_MIN_PX
    ) {
      latchedFixedBottom = null;
      baselineFixedBottom = input.fixedBottom;
    }
  } else if (!input.editableFocused) {
    if (!input.keyboardWasOpen) {
      baselineFixedBottom = input.fixedBottom;
    } else if (input.fixedBottom >= baselineFixedBottom - 60) {
      // The keyboard finished closing: settle on the real bottom.
      baselineFixedBottom = Math.max(baselineFixedBottom, input.fixedBottom);
    }
  } else if (input.fixedBottom > baselineFixedBottom) {
    // The window grew or browser chrome hid: the full bottom rose.
    baselineFixedBottom = input.fixedBottom;
  }
  return {
    baselineFixedBottom,
    baselineWidth: input.innerWidth,
    latchedFixedBottom,
  };
}

/** One Android keyboard observation, resolved without touching the DOM. */
type AndroidKeyboardInput = {
  /** The occlusion KeyboardInsetsPlugin reports. */
  reportedInset: number;
  fixedBottom: number;
  baselineFixedBottom: number;
  baselineWidth: number;
  innerWidth: number;
  /** True on API 30+, where the plugin hands the WebView zeroed IME
   *  insets, so the WebView layout never shrinks for the keyboard. */
  animated?: boolean;
};

/**
 * Resolves one Android observation.
 *
 * API 30+ (`animated`) keeps the WebView full height and reports the whole
 * keyboard, so the reported inset is already exact and no layout shrink is
 * ever subtracted, even across a rotation where the height changes by more
 * than the IME reports. An older WebView can also resize for the IME
 * (adjustResize), which would subtract the same keyboard twice: the layout
 * shrink measured from the closed-keyboard baseline is removed from the
 * reported inset, never below zero.
 */
export function resolveAndroidKeyboard(input: AndroidKeyboardInput) {
  const layoutShrink =
    !input.animated &&
    input.reportedInset > 0 &&
    input.baselineWidth === input.innerWidth
      ? Math.max(0, input.baselineFixedBottom - input.fixedBottom)
      : 0;
  const inset = Math.max(0, input.reportedInset - layoutShrink);
  return {
    inset,
    visibleBottom: Math.max(0, input.fixedBottom - inset),
    keyboardOpen: input.reportedInset > 0,
  };
}

/**
 * Folds one observation into the Android closed-keyboard baseline.
 *
 * The baseline is the layout's full bottom, so it follows the window only
 * while the IME is closed. While the IME is open nothing is adopted: a
 * rotation changes the width and height together, and adopting either half
 * would let the double-subtraction guard compare a portrait height against a
 * landscape one on API 24-29. Once the IME closes, both refresh together.
 */
export function trackAndroidKeyboardBaseline(input: {
  fixedBottom: number;
  baselineFixedBottom: number;
  baselineWidth: number;
  innerWidth: number;
  reportedInset: number;
}) {
  const open = input.reportedInset > 0;
  return {
    baselineFixedBottom: open ? input.baselineFixedBottom : input.fixedBottom,
    baselineWidth: open ? input.baselineWidth : input.innerWidth,
  };
}

/**
 * A zero-size element pinned to the bottom of the fixed containing block:
 * its rect is the real edge every `position: fixed; bottom: 0` surface sits
 * on, where `window.innerHeight` can disagree after a layout resize or inside
 * an embedded WebView. Guarded for the unit stub, which has no document.
 */
function createFixedBottomProbe() {
  if (typeof document === "undefined" || !document.body) {
    return { read: () => window.innerHeight, remove: () => {} };
  }
  const probe = document.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText =
    "position: fixed; left: 0; bottom: 0; width: 0; height: 0; visibility: hidden; pointer-events: none; contain: strict;";
  document.body.append(probe);
  return {
    read: () => Math.round(probe.getBoundingClientRect().bottom),
    remove: () => probe.remove(),
  };
}

/** True while the focused element can raise the soft keyboard. */
function editableFocused(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement;
  return (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLElement && active.isContentEditable)
  );
}

/** Web and desktop source of truth: the visual viewport carries the keyboard,
 *  so it shrinks (and pans) while the layout viewport stays put, or the
 *  layout viewport shrinks too under `resizes-content`. Pinch zoom shrinks
 *  the visual viewport as well, so a zoomed page reads as "no keyboard". */
function visualViewportKeyboardListener(
  onChange: (sample: KeyboardInsetSample) => void,
): () => void {
  const probe = createFixedBottomProbe();
  let baselineFixedBottom = probe.read();
  let baselineWidth = window.innerWidth;
  let latchedFixedBottom: number | null = null;
  // The keyboard was open on the previous sample: a width change under it
  // (rotation, split screen) must not read the momentary geometry as closed.
  let keyboardWasOpen = false;
  // Read once: a matchMedia per frame would allocate a query every sample.
  const coarsePointer =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(pointer: coarse)")
      : null;
  const touchOrPhone = () =>
    window.innerWidth < 768 || coarsePointer?.matches === true;
  const sample = (): KeyboardInsetSample => {
    const fixedBottom = probe.read();
    const focused = editableFocused();
    const tracked = trackWebKeyboardBaseline({
      fixedBottom,
      innerWidth: window.innerWidth,
      editableFocused: focused,
      keyboardWasOpen,
      baselineFixedBottom,
      baselineWidth,
      latchedFixedBottom,
    });
    baselineFixedBottom = tracked.baselineFixedBottom;
    baselineWidth = tracked.baselineWidth;
    latchedFixedBottom = tracked.latchedFixedBottom;
    const viewport = window.visualViewport;
    const reading = resolveWebKeyboard({
      viewport: viewport
        ? {
            height: viewport.height,
            offsetTop: viewport.offsetTop,
            scale: viewport.scale,
          }
        : null,
      fixedBottom,
      baselineFixedBottom,
      baselineWidth,
      innerWidth: window.innerWidth,
      editableFocused: focused,
      touchOrPhone: touchOrPhone(),
      layoutKeyboardLatch: latchedFixedBottom !== null,
    });
    keyboardWasOpen = reading.keyboardOpen;
    return {
      inset: reading.inset,
      visibleBottom: reading.visibleBottom,
      fixedBottom,
      keyboardOpen: reading.keyboardOpen,
    };
  };
  // Resize and scroll often fire together; one publish per frame is enough.
  let frame = 0;
  const publish = () => {
    frame = 0;
    onChange(sample());
  };
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(publish);
  };
  // A sample on each focus change keeps the layout baseline honest.
  window.addEventListener("resize", schedule);
  window.visualViewport?.addEventListener("resize", schedule);
  window.visualViewport?.addEventListener("scroll", schedule);
  document.addEventListener("focusin", schedule);
  document.addEventListener("focusout", schedule);
  publish();
  return () => {
    if (frame) cancelAnimationFrame(frame);
    window.removeEventListener("resize", schedule);
    window.visualViewport?.removeEventListener("resize", schedule);
    window.visualViewport?.removeEventListener("scroll", schedule);
    document.removeEventListener("focusin", schedule);
    document.removeEventListener("focusout", schedule);
    probe.remove();
  };
}

/** Subscribes to soft keyboard occlusion on this host. Android reads the
 *  native KeyboardInsets plugin; web and desktop read the visual viewport. */
export function subscribeKeyboardInset(
  onChange: (sample: KeyboardInsetSample) => void,
): () => void {
  if (detectHost() !== "android") {
    return visualViewportKeyboardListener(onChange);
  }
  const probe = createFixedBottomProbe();
  // On API 30+ the keyboard never changes this WebView's layout, so the read
  // is cached and refreshed on window resize. An older report or a closed
  // keyboard still reads it, which keeps the double-subtraction guard exact.
  let cachedFixedBottom = probe.read();
  const refreshFixedBottom = () => {
    cachedFixedBottom = probe.read();
  };
  window.addEventListener("resize", refreshFixedBottom, { passive: true });
  let baselineFixedBottom = cachedFixedBottom;
  let baselineWidth = window.innerWidth;
  const sample = (state: KeyboardInsetsState): KeyboardInsetSample => {
    if (state.inset === 0 || !state.animated) refreshFixedBottom();
    const fixedBottom = cachedFixedBottom;
    const baseline = trackAndroidKeyboardBaseline({
      fixedBottom,
      baselineFixedBottom,
      baselineWidth,
      innerWidth: window.innerWidth,
      reportedInset: state.inset,
    });
    baselineFixedBottom = baseline.baselineFixedBottom;
    baselineWidth = baseline.baselineWidth;
    const reading = resolveAndroidKeyboard({
      reportedInset: state.inset,
      fixedBottom,
      baselineFixedBottom,
      baselineWidth,
      innerWidth: window.innerWidth,
      animated: state.animated,
    });
    return {
      inset: reading.inset,
      visibleBottom: reading.visibleBottom,
      fixedBottom,
      keyboardOpen: reading.keyboardOpen,
      safeInsets: {
        top: state.safeTop,
        right: state.safeRight,
        bottom: state.safeBottom,
        left: state.safeLeft,
      },
    };
  };
  // Unsubscribing must also cancel the late writes the async plugin calls
  // below can still deliver.
  let active = true;
  const unsubscribe = nativeListener(
    () =>
      keyboardInsets().then(async ({ plugin }) => {
        const handle = await plugin.addListener("inset", (state) => {
          if (active) onChange(sample(state));
        });
        // Sync the state the keyboard already had when the page (re)loaded;
        // listener events cover every change from the subscription onward.
        try {
          const state = await plugin.get();
          if (active) onChange(sample(state));
        } catch {
          // The listener above still reports every change.
        }
        return handle;
      }),
    () => visualViewportKeyboardListener(onChange),
  );
  return () => {
    active = false;
    unsubscribe();
    window.removeEventListener("resize", refreshFixedBottom);
    probe.remove();
  };
}
