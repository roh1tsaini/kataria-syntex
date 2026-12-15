import {
  createContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createLayoutFrame } from "@/ui/lib/layout-frame";
import { getMotionTiming, reducedMotionList } from "@/ui/lib/motion";
import {
  computeSheetKeyboardAdjustment,
  getKeyboardInsetState,
  subscribeKeyboardInsetState,
} from "@/ui/lib/keyboard-inset";

type SheetChoice = {
  id: string;
  title: string;
  selectedLabel?: string;
  close: () => void;
};

type SheetHost = {
  open: boolean;
  slot: RefObject<HTMLDivElement | null>;
  show: (choice: SheetChoice) => void;
  hide: (id: string) => void;
};

export const SheetHostContext = createContext<SheetHost | null>(null);

export function useSheetChoiceHost(open: boolean) {
  const [choice, setChoice] = useState<SheetChoice | null>(null);
  const slot = useRef<HTMLDivElement>(null);
  const show = useCallback((next: SheetChoice) => {
    setChoice((current) =>
      current?.id === next.id &&
      current.title === next.title &&
      current.selectedLabel === next.selectedLabel
        ? current
        : next,
    );
  }, []);
  const hide = useCallback((id: string) => {
    setChoice((current) => (current?.id === id ? null : current));
  }, []);
  const context = useMemo<SheetHost>(
    () => ({ open, slot, show, hide }),
    [open, show, hide],
  );

  useEffect(() => {
    if (!open && choice) choice.close();
  }, [open, choice]);

  return { choice, slot, context };
}

/** Inputs that take typing, where a shrinking list is not a view switch. */
const TYPING_INPUT_TYPES = new Set([
  "text",
  "search",
  "email",
  "number",
  "password",
  "tel",
  "url",
]);

/** True while a field inside the sheet holds the caret and takes typing. */
function isTypingIn(element: HTMLElement): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !element.contains(active))
    return false;
  if (active instanceof HTMLTextAreaElement) return true;
  if (active instanceof HTMLInputElement)
    return TYPING_INPUT_TYPES.has(active.type);
  return active.isContentEditable;
}

/** True when a swap replaced elements rather than only text inside them. */
function swappedElements(records: MutationRecord[]): boolean {
  for (const record of records) {
    const { addedNodes, removedNodes } = record;
    for (let index = 0; index < addedNodes.length; index += 1) {
      if (addedNodes[index]?.nodeType === Node.ELEMENT_NODE) return true;
    }
    for (let index = 0; index < removedNodes.length; index += 1) {
      if (removedNodes[index]?.nodeType === Node.ELEMENT_NODE) return true;
    }
  }
  return false;
}

/**
 * Only a change the person makes to the sheet's structure - switching step or
 * mode, or swapping one view for another - resizes it with motion.
 *
 * A step or mode switch is an explicit attribute (`data-open`, `data-choosing`)
 * and morphs even while a field holds the caret, because the whole view is
 * replaced. Typing in a field filters a list and swaps text without morphing
 * the island under the keyboard, and that includes the `hidden` flags a filter
 * sets on the options it just hid.
 */
/**
 * True when every record landed inside a picker virtual list. Rows recycle
 * there while the list scrolls: the island's height, scroller and bars do
 * not move, so such a batch is neither a structure change nor a reason to
 * drop cached lift geometry.
 */
function onlyVirtualListRecords(records: MutationRecord[]): boolean {
  return (
    records.length > 0 &&
    records.every(
      (record) =>
        record.target instanceof Element &&
        record.target.closest(".register-virtual-list, [data-virtual-list]"),
    )
  );
}

function changedStructure(records: MutationRecord[], element: HTMLElement) {
  if (onlyVirtualListRecords(records)) return false;
  let hasHiddenAttr = false;
  for (const record of records) {
    if (record.type === "attributes") {
      if (record.attributeName !== "hidden") return true;
      hasHiddenAttr = true;
    }
  }
  if (isTypingIn(element)) return false;
  return hasHiddenAttr || swappedElements(records);
}

/** Fields whose focus raises the soft keyboard. */
const KEYBOARD_FIELD_SELECTOR =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable="true"]';

/** Room the focused field keeps above the keyboard's covered edge. */
const KEYBOARD_FIELD_CLEARANCE = 16;

/** The island's top gap when the token cannot be read back. */
const SHEET_TOP_GAP_FALLBACK = 16;

/** The island's bottom gap when the token cannot be read back. */
const SHEET_ISLAND_GAP_FALLBACK = 12;

/** The island's known scrollers, most specific first: a searchable picker's
 *  option list wins over the island's generic scroll wrappers. */
const KNOWN_SHEET_SCROLLERS =
  ".picker-sheet .picker-sheet-list, .row-sheet-body, .ui-field-sheet-scroll, .ui-form-sheet-choice-scroll";

/** Reads one of the sheet's geometry tokens as px, falling back when the
 *  token does not resolve to a length the controller can compute with. */
function sheetToken(
  styles: CSSStyleDeclaration,
  name: string,
  fallback: number,
): number {
  const value = Number.parseFloat(styles.getPropertyValue(name));
  return Number.isFinite(value) ? value : fallback;
}

/**
 * The nearest scrollable element between the focused field and the island,
 * then the island's own known scrollers, then the island itself when it
 * scrolls its content (phone alert islands). Scrolling these keeps the
 * focused field clear without moving the whole island.
 */
function nearestSheetScroller(
  field: HTMLElement,
  popup: HTMLElement,
): HTMLElement | null {
  for (
    let node = field.parentElement;
    node && node !== popup;
    node = node.parentElement
  ) {
    if (node instanceof HTMLElement) {
      const { overflowY } = getComputedStyle(node);
      if (overflowY === "auto" || overflowY === "scroll") return node;
    }
  }
  const known = popup.querySelector<HTMLElement>(KNOWN_SHEET_SCROLLERS);
  if (known) return known;
  const { overflowY } = getComputedStyle(popup);
  return overflowY === "auto" || overflowY === "scroll" ? popup : null;
}

/**
 * The keyboard lift's static geometry for one field and viewport: the
 * sheet tokens, the resolved scroller and the scan/top bar heights. The
 * IME animation calls the lift per frame, and most of these reads cannot
 * change while the keyboard moves; keying the cache on the field and the
 * viewport height, and dropping it on structure, resize-observer and
 * reset events (the observers the hook already owns), keeps the arithmetic
 * identical while the per-frame path only re-reads rects and scroll metrics.
 */
type LiftGeometryCache = {
  field: HTMLElement | null;
  viewportHeight: number;
  minSheetTop: number;
  baseBottom: number;
  scroller: HTMLElement | null;
  scanBarHeight: number;
  topBarHeight: number;
};

/**
 * Refit an open sheet before a change to its content can paint at a new
 * size, and keep the focused field readable above a soft keyboard with the
 * least motion: the field's scroller scrolls first, the island lifts only
 * for what scrolling cannot reveal (`--sheet-keyboard-lift`), the scrollers
 * carry keyboard scroll room (`--sheet-keyboard-pad`), and the in-card scan
 * slot pins itself on the keyboard (`--sheet-keyboard-covered`).
 */
export function useSheetResizeMotion(enabled: boolean) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!enabled || !element) return;

    const reducedMotion = reducedMotionList();
    const height = () => element.getBoundingClientRect().height;
    const isOpen = () => !element.hidden && element.hasAttribute("data-open");
    let target = isOpen() ? height() : null;
    let animation: Animation | null = null;
    let contentAnimation: Animation | null = null;
    let animFrom = 0;
    let animTo = 0;
    let unlock = 0;
    let liftGeometry: LiftGeometryCache | null = null;

    const syncTargetFrame = createLayoutFrame(() => {
      if (!animation) target = isOpen() ? height() : null;
    });

    function reset() {
      liftGeometry = null;
      if (unlock) cancelAnimationFrame(unlock);
      unlock = 0;
      syncTargetFrame.cancel();
      animation?.cancel();
      animation = null;
      contentAnimation?.cancel();
      contentAnimation = null;
      if (element) delete element.dataset.sheetMorphing;
      target = isOpen() ? height() : null;
    }

    /**
     * A view switch inside an open island replaces the visible panel. Fading
     * the arriving panel in place keeps the swap soft without moving the top
     * bar, which stays solid and glides with the height morph.
     */
    function crossFadeContent() {
      if (!element || reducedMotion?.matches) return;
      const timing = {
        ...getMotionTiming("enter"),
        fill: "backwards" as const,
      };
      if (timing.duration === 0) return;
      const panel = element.querySelector<HTMLElement>(
        element.hasAttribute("data-choosing")
          ? ".ui-field-sheet-choice:not([hidden]), .ui-form-sheet-choice:not([hidden])"
          : ".ui-field-sheet-primary:not([hidden]), .row-sheet-body",
      );
      if (!panel || typeof panel.animate !== "function") return;
      contentAnimation?.cancel();
      const next = panel.animate([{ opacity: 0 }, { opacity: 1 }], timing);
      contentAnimation = next;
      next.onfinish = () => {
        if (contentAnimation === next) contentAnimation = null;
      };
    }

    function morph() {
      if (!element) return;
      const running = animation?.playState === "running" ? animation : null;
      let from: number | null = target;
      if (running) {
        // Compute the currently displayed animated height from WAAPI
        // progress instead of toggling `running.effect = null` (which forces
        // an extra synchronous style/layout flush).
        const progress = running.effect?.getComputedTiming().progress;
        from =
          typeof progress === "number"
            ? animFrom + (animTo - animFrom) * progress
            : animTo;
        running.cancel();
        animation = null;
        delete element.dataset.sheetMorphing;
      }
      const nextTarget = height();
      target = nextTarget;
      if (from === null) return;
      const delta = nextTarget - from;
      if (Math.abs(delta) < 4) return;

      const timing = {
        ...getMotionTiming("navigation"),
        fill: "backwards" as const,
      };
      // Reduced motion resolves the duration to zero: the box lands at once.
      if (timing.duration === 0 || typeof element.animate !== "function")
        return;

      animFrom = from;
      animTo = nextTarget;
      const next = element.animate(
        [{ height: `${from}px` }, { height: `${nextTarget}px` }],
        timing,
      );
      animation = next;
      // Keep transient scrollbars out of the glide; the scrollers keep their
      // own scroll positions.
      element.dataset.sheetMorphing = "true";
      next.onfinish = () => {
        if (animation !== next) return;
        animation = null;
        delete element.dataset.sheetMorphing;
        // The resting size may have moved under the animation (a list that
        // filtered while it ran), so read it back for the next switch.
        target = isOpen() ? height() : null;
      };
    }

    // One morph per frame: further structural changes wait for the next read.
    function schedule() {
      if (unlock) return;
      unlock = requestAnimationFrame(() => {
        unlock = 0;
      });
      morph();
    }

    const content = new MutationObserver((records) => {
      // Any structural batch outside the virtual list can move the scan
      // slot, the top bar or the scroller the lift resolved, so the cached
      // geometry is stale.
      if (!onlyVirtualListRecords(records)) liftGeometry = null;
      if (!isOpen() || reducedMotion?.matches) {
        reset();
        return;
      }
      if (!changedStructure(records, element)) {
        // Typing in a filter/search input resizes the list without motion;
        // ResizeObserver updates `target` from `borderBoxSize` without forcing
        // a synchronous layout read on every keystroke.
        return;
      }
      if (
        records.some(
          (record) =>
            record.type === "attributes" &&
            record.attributeName === "data-choosing",
        )
      ) {
        crossFadeContent();
      }
      schedule();
    });
    content.observe(element, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-open", "data-choosing", "hidden"],
    });

    // Font and viewport changes update the resting size without animating;
    // while the keyboard covers the viewport they also resync the lift and
    // covered height to the new geometry.
    const size = new ResizeObserver((entries) => {
      // Any resize can move the bar heights or scroller the lift resolved,
      // including one that lands mid-morph, so drop the cache for every
      // batch; only the resting-size sync waits for an animation-free resize.
      liftGeometry = null;
      if (!animation) {
        if (!isOpen()) {
          target = null;
        } else {
          const blockSize = entries.at(-1)?.borderBoxSize?.[0]?.blockSize;
          if (typeof blockSize === "number" && blockSize > 0) {
            target = blockSize;
          } else {
            syncTargetFrame.schedule();
          }
        }
      }
      if (getKeyboardInsetState().inset > 0) keyboardLiftFrame.schedule();
    });
    size.observe(element);
    window.addEventListener("resize", reset);
    reducedMotion?.addEventListener("change", reset);

    // The shared keyboard state measures the covered viewport once; this
    // controller turns it into the minimal island adjustment. Custom
    // property writes never reach the height morph above: its observer
    // listens for structure, not style.
    let currentLift = 0;
    let currentPad = 0;
    let writtenLift: string | null = null;
    let writtenPad: string | null = null;
    let writtenCovered: string | null = null;
    let lastLiftedField: HTMLElement | null = null;
    let lastLiftedInset = 0;
    let lastLiftedVisibleBottom = 0;

    const setSheetVar = (
      name:
        | "--sheet-keyboard-lift"
        | "--sheet-keyboard-pad"
        | "--sheet-keyboard-covered",
      value: string | null,
    ) => {
      if (name === "--sheet-keyboard-lift") {
        if (writtenLift === value) return;
        writtenLift = value;
      } else if (name === "--sheet-keyboard-pad") {
        if (writtenPad === value) return;
        writtenPad = value;
      } else {
        if (writtenCovered === value) return;
        writtenCovered = value;
      }
      if (value === null) element.style.removeProperty(name);
      else element.style.setProperty(name, value);
    };

    const clearKeyboardAdjustment = () => {
      liftGeometry = null;
      currentLift = 0;
      currentPad = 0;
      lastLiftedField = null;
      lastLiftedInset = 0;
      lastLiftedVisibleBottom = 0;
      setSheetVar("--sheet-keyboard-lift", null);
      setSheetVar("--sheet-keyboard-pad", null);
      setSheetVar("--sheet-keyboard-covered", null);
    };

    const applyKeyboardLift = () => {
      if (!isOpen()) {
        clearKeyboardAdjustment();
        return;
      }
      const { inset, visibleBottom } = getKeyboardInsetState();
      if (inset <= 0) {
        clearKeyboardAdjustment();
        return;
      }
      const active = document.activeElement;
      const field =
        active instanceof HTMLElement &&
        element.contains(active) &&
        active.matches(KEYBOARD_FIELD_SELECTOR)
          ? active
          : null;

      // Batch all DOM reads before any style/scroll writes to avoid layout thrash.
      // Resting coordinates: where the island sits with no lift, derived
      // from resolved tokens and from rect differences that CSS `translate`
      // and `translateY` transitions cannot move. The web animates `translate`
      // over --duration-navigation, so measuring the visual rect
      // mid-transition would double-count the lift this function just
      // wrote; resting coordinates make t=0, mid-transition and settled
      // recomputes all read the exact same inputs.
      // The tokens, scroller and bar heights cannot change while the IME
      // animates, so they are resolved once per field and viewport; the
      // structure, resize and reset paths above drop the cache when they
      // can. Rects and scroll metrics below still read live every frame.
      if (
        !liftGeometry ||
        liftGeometry.field !== field ||
        liftGeometry.viewportHeight !== window.innerHeight
      ) {
        const styles = getComputedStyle(element);
        const topGap = sheetToken(
          styles,
          "--sheet-top-gap",
          SHEET_TOP_GAP_FALLBACK,
        );
        const safeTop = sheetToken(styles, "--safe-area-inset-top", 0);
        const islandGap = sheetToken(
          styles,
          "--sheet-island-gap",
          SHEET_ISLAND_GAP_FALLBACK,
        );
        const safeBottom = sheetToken(styles, "--safe-area-inset-bottom", 0);
        const scanSlot = element.querySelector<HTMLElement>(
          '[data-slot="sheet-scan-slot"]',
        );
        liftGeometry = {
          field,
          viewportHeight: window.innerHeight,
          minSheetTop: topGap + safeTop,
          baseBottom: Math.max(islandGap, safeBottom),
          scroller: field
            ? nearestSheetScroller(field, element)
            : element.querySelector<HTMLElement>(KNOWN_SHEET_SCROLLERS),
          // An empty slot collapses to nothing, so its height counts only
          // once the scan pill fills it; the focused field clears that bar
          // too, not just the keys.
          scanBarHeight: scanSlot ? scanSlot.offsetHeight : 0,
          topBarHeight:
            element.querySelector<HTMLElement>(".sheet-top-bar")
              ?.offsetHeight ?? 0,
        };
      }
      const { minSheetTop, baseBottom, scroller, scanBarHeight, topBarHeight } =
        liftGeometry;
      const maxAtRest = Math.max(
        0,
        window.innerHeight - minSheetTop - baseBottom,
      );
      const restingPopupBottom = window.innerHeight - baseBottom;

      const popupRect = element.getBoundingClientRect();
      const fieldRect = field ? field.getBoundingClientRect() : null;
      const elementScrollHeight =
        scroller === element ? element.scrollHeight : 0;
      const scrollerClientHeight = scroller ? scroller.clientHeight : 0;
      const scrollerScrollHeight = scroller ? scroller.scrollHeight : 0;
      const scrollerScrollTop = scroller ? scroller.scrollTop : 0;
      const scrollerTop =
        scroller && scroller !== element && fieldRect
          ? scroller.getBoundingClientRect().top
          : 0;

      // The card's natural height with any previously applied pad backed
      // out, capped at the resting ceiling. Only the scroller's content
      // carries the pad, so subtracting currentPad here keeps this stable
      // across recomputes instead of growing frame over frame.
      let unpaddedHeight = popupRect.height;
      if (scroller === element) {
        unpaddedHeight = Math.min(
          maxAtRest,
          Math.max(0, elementScrollHeight - currentPad),
        );
      } else if (scroller && scrollerClientHeight > 0) {
        unpaddedHeight = Math.min(
          maxAtRest,
          Math.max(
            0,
            popupRect.height -
              scrollerClientHeight +
              (scrollerScrollHeight - currentPad),
          ),
        );
      }
      const restingPopupTop = restingPopupBottom - unpaddedHeight;
      const restingFieldBottom = fieldRect
        ? restingPopupBottom - (popupRect.bottom - fieldRect.bottom)
        : 0;
      const naturalScrollHeight = scroller
        ? currentPad > 0
          ? scrollerScrollHeight - currentPad
          : scrollerScrollHeight
        : 0;

      let nextLift = currentLift;
      let adjustment: ReturnType<typeof computeSheetKeyboardAdjustment> | null =
        null;
      if (field) {
        // Step 1: a card already pinned at its max-height ceiling cannot
        // grow by a single pixel, so its pad opens scroll room inside the
        // fixed height. A shorter card measures its natural scroll room
        // instead, backing out any stale pad so it is never counted as
        // scrollable content.
        let maxScrollable = 0;
        if (unpaddedHeight >= maxAtRest - 1) {
          const pinnedPad =
            Math.max(0, Math.round(restingPopupBottom - visibleBottom)) +
            scanBarHeight;
          if (scroller) {
            maxScrollable = Math.max(
              0,
              naturalScrollHeight +
                pinnedPad -
                scrollerClientHeight -
                scrollerScrollTop,
            );
          }
        } else if (scroller) {
          maxScrollable = Math.max(
            0,
            naturalScrollHeight - scrollerClientHeight - scrollerScrollTop,
          );
        }

        // Step 2: resting coordinates with a zero current lift, so the
        // pure adjustment computes the full lift from scratch every time.
        adjustment = computeSheetKeyboardAdjustment({
          fieldBottom: restingFieldBottom,
          visibleBottom: visibleBottom - scanBarHeight,
          clearance: KEYBOARD_FIELD_CLEARANCE,
          maxScrollable,
          sheetTop: restingPopupTop,
          minSheetTop,
          currentLift: 0,
        });
        nextLift = adjustment.nextLift;
      }

      // How much of the island's bottom edge will rest behind the keyboard
      // once the new lift lands; the scan slot rides up by exactly this to
      // stay inside the card while sitting on the keyboard.
      const projectedBottom = restingPopupBottom - nextLift;
      const rawCovered = Math.max(
        0,
        Math.round(projectedBottom - visibleBottom),
      );
      // A card is pinned at its CSS max-height ceiling (which the lift
      // itself shrinks) when its natural height fills the shrunken cap.
      // This is true both for naturally tall cards and for medium cards
      // whose lift clamped at minSheetTop.
      const pinnedAtMaxHeight = unpaddedHeight >= maxAtRest - nextLift - 1;
      let nextPadValue: string | null | undefined;
      if (field) {
        // Step 4: a pinned card gains nothing in outer height from the pad,
        // so pad freely for scroll room; any other card stays crisp at its
        // natural height with no pad at all.
        if (pinnedAtMaxHeight) {
          const nextPad = rawCovered + scanBarHeight;
          currentPad = nextPad;
          nextPadValue = `${nextPad}px`;
        } else {
          currentPad = 0;
          nextPadValue = null;
        }
      } else if (!pinnedAtMaxHeight) {
        // Focus moved off every text field while the keyboard still covers
        // the island: keep the lift, and drop the pad unless the pinned
        // card still needs the room.
        currentPad = 0;
        nextPadValue = null;
      }

      // The covered height can never exceed the card's own body height, so
      // the scan bar never translates up onto the top bar.
      const covered = Math.min(
        Math.max(0, Math.round(unpaddedHeight - topBarHeight - scanBarHeight)),
        rawCovered,
      );

      let scrollDeltaTotal = 0;
      if (field && adjustment && scroller) {
        // Step 5: reveal the field. Direct scrollTop keeps the caret and
        // its keyboard untouched; a smooth scroll here can blur the field
        // it is trying to help.
        if (adjustment.scrollDelta > 0) {
          scrollDeltaTotal += adjustment.scrollDelta;
        }
        // What neither the scroller nor the lift could reach: the lift
        // clamped at minSheetTop pins the card at its ceiling, so the pad
        // written above leaves exactly this much scrollable.
        const deficit = Math.round(
          restingFieldBottom -
            (visibleBottom - scanBarHeight - KEYBOARD_FIELD_CLEARANCE),
        );
        const unreached = Math.max(
          0,
          deficit - adjustment.scrollDelta - adjustment.nextLift,
        );
        if (unreached > 0) {
          scrollDeltaTotal += unreached;
        }
        // A field scrolled above the scroller's top edge (a search input
        // above a picker list) scrolls back into view cleanly.
        if (scroller !== element && fieldRect && fieldRect.top < scrollerTop) {
          scrollDeltaTotal -= Math.max(
            0,
            scrollerTop - fieldRect.top + KEYBOARD_FIELD_CLEARANCE,
          );
        }
      }

      // Batch all DOM writes after reads.
      lastLiftedField = field;
      lastLiftedInset = inset;
      lastLiftedVisibleBottom = visibleBottom;
      if (field) {
        currentLift = nextLift;
        setSheetVar("--sheet-keyboard-lift", `${nextLift}px`);
      }
      if (nextPadValue !== undefined) {
        setSheetVar("--sheet-keyboard-pad", nextPadValue);
      }
      setSheetVar("--sheet-keyboard-covered", `${covered}px`);
      if (scroller && scrollDeltaTotal !== 0) {
        scroller.scrollTop = scrollerScrollTop + scrollDeltaTotal;
      }
    };

    // Keyboard, focus and caret updates share one coalesced read per frame.
    const keyboardLiftFrame = createLayoutFrame(applyKeyboardLift);
    const scheduleKeyboardLift = () => keyboardLiftFrame.schedule();

    const onSelectionChange = () => {
      const { inset, visibleBottom } = getKeyboardInsetState();
      if (inset <= 0) return;
      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || !element.contains(active)) return;
      // Typing in the already-lifted field fires `selectionchange` on every
      // character; skip the ancestor walk when focus and keyboard inset did
      // not change. Focus switches, keyboard moves and sheet resizes still
      // schedule via `focusin`, `subscribeKeyboardInsetState` and `size`.
      if (
        active === lastLiftedField &&
        inset === lastLiftedInset &&
        visibleBottom === lastLiftedVisibleBottom
      ) {
        return;
      }
      scheduleKeyboardLift();
    };

    applyKeyboardLift();
    const unsubscribeKeyboard =
      subscribeKeyboardInsetState(scheduleKeyboardLift);
    element.addEventListener("focusin", scheduleKeyboardLift);
    document.addEventListener("selectionchange", onSelectionChange);

    return () => {
      if (unlock) cancelAnimationFrame(unlock);
      syncTargetFrame.cancel();
      content.disconnect();
      size.disconnect();
      window.removeEventListener("resize", reset);
      reducedMotion?.removeEventListener("change", reset);
      keyboardLiftFrame.cancel();
      unsubscribeKeyboard();
      element.removeEventListener("focusin", scheduleKeyboardLift);
      document.removeEventListener("selectionchange", onSelectionChange);
      clearKeyboardAdjustment();
      animation?.cancel();
      contentAnimation?.cancel();
      delete element.dataset.sheetMorphing;
    };
  }, [enabled, element]);

  return setElement;
}
