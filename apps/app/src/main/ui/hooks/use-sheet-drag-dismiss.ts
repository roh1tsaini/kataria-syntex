import { useLayoutEffect, useRef, useState } from "react";

/** What a released sheet drag is decided from. */
export type SheetDragRelease = {
  /** Downward distance travelled from the touch start, in px. */
  dy: number;
  /** The sheet's height in px. */
  height: number;
  /** Downward speed in px/ms over the trailing gesture window. */
  velocity: number;
};

/** Whether a released sheet drag commits to dismissing the island: far
 *  enough, a proportional share of its height, or a fast short flick. */
export function resolveSheetDrag({ dy, height, velocity }: SheetDragRelease) {
  return (
    dy > 80 || (height > 0 && dy > height * 0.3) || (dy > 24 && velocity > 0.5)
  );
}

/** How far a drag has pulled the sheet along, 0..1, complete at half its
 *  height so the scrim keeps a visible edge until the very end. */
export function sheetDragProgress(dy: number, height: number) {
  return Math.min(Math.max(dy / Math.max(height * 0.5, 1), 0), 1);
}

/**
 * Whether a released drag swallows the click that follows it. Two things must
 * hold at once: the pull claimed the touch (a plain tap owns its click), and
 * the click is the finger's own trusted one. A dialog dismisses by clicking its
 * own close button from `onDismiss`, and that programmatic click is never the
 * finger's: swallowing it left the sheet open and springing back.
 */
export function swallowsReleasedClick({
  claimed,
  trusted,
}: {
  claimed: boolean;
  trusted: boolean;
}) {
  return claimed && trusted;
}

/** Escape belongs to the drag only once the pull is claimed; before that the
 *  key still closes the sheet it was pressed in. */
export function escapeAbandonsDrag(claimed: boolean) {
  return claimed;
}

/** A pull becomes the sheet's own drag once it is clearly downward. */
const CLAIM_DISTANCE = 8;
const CLAIM_DOMINANCE = 1.2;
/** Only the trailing window of movement decides the release speed, so
 *  pausing before letting go never fakes a fast flick. */
const VELOCITY_WINDOW = 80;
const VELOCITY_SPAN = 4;

/** Controls that own their taps; a drag starting elsewhere still reads as a
 *  drag from the surface. Choice rows ([role="option"]) stay draggable on
 *  purpose: a choice list pulled down from its first row steps the sheet
 *  back, while a tap on a row still selects it. */
const INTERACTIVE_SELECTOR =
  'button, a, input, textarea, select, [role="button"], [role="combobox"], [role="slider"], [contenteditable="true"]';

/** The backdrop that dims the page behind a sheet, a sibling of the popup. */
const OVERLAY_SELECTOR =
  '[data-slot="dialog-overlay"], [data-slot="field-action-sheet-overlay"], [data-slot="alert-dialog-overlay"]';

/** Marks a surface the finger is dragging; the phone CSS pins the popup to
 *  the drag while it is set. */
const DRAGGING_ATTRIBUTE = "data-sheet-dragging";

type VelocitySample = { time: number; y: number };

/** Downward px/ms over the recorded trailing window, 0 when the window is
 *  too short or too sparse to measure a real flick. */
function trailingVelocity(samples: VelocitySample[]) {
  if (samples.length < 2) return 0;
  const first = samples[0];
  const last = samples[samples.length - 1];
  const span = last.time - first.time;
  if (span < VELOCITY_SPAN) return 0;
  return (last.y - first.y) / span;
}

/**
 * Drag-to-dismiss for a phone bottom sheet. While enabled, a downward touch
 * or pen pull claims the popup once it passes the claim threshold and before
 * the browser can turn it into a scroll, pins it to the finger through
 * `--sheet-drag-y` (and `--sheet-drag-progress` on its sibling backdrop), and
 * hands it back its own transition on release: a committed drag dismisses
 * through `onDismiss` in the same frame, a refused one springs back to rest.
 * Escape abandons a drag in flight. Upward and mouse pulls stay native, and a
 * drag never activates the control under the finger.
 */
export function useSheetDragDismiss({
  enabled,
  onDismiss,
}: {
  enabled: boolean;
  onDismiss: () => void;
}) {
  const [sheet, setSheet] = useState<HTMLElement | null>(null);
  // Handlers read the latest callbacks without re-arming the listeners.
  const latest = useRef({ enabled, onDismiss });
  latest.current = { enabled, onDismiss };

  useLayoutEffect(() => {
    if (!enabled) return;
    const popup = sheet;
    if (!popup) return;

    // A kept-mounted island has nothing to drag while it is closed.
    const isOpen = () => !popup.hidden && popup.hasAttribute("data-open");

    const overlayOf = () => {
      for (
        let sibling = popup.previousElementSibling;
        sibling;
        sibling = sibling.previousElementSibling
      ) {
        if (
          sibling instanceof HTMLElement &&
          sibling.matches(OVERLAY_SELECTOR)
        ) {
          return sibling;
        }
      }
      return null;
    };

    const scrollsDown = (element: HTMLElement) => {
      const { overflowY } = getComputedStyle(element);
      return (
        (overflowY === "auto" || overflowY === "scroll") &&
        element.scrollHeight > element.clientHeight
      );
    };

    /** Scroll containers between the touch and the island itself. A pull
     *  down belongs to the sheet only while none holds content above. */
    const scrollersFrom = (target: Element) => {
      const found: HTMLElement[] = [];
      for (let node: Element | null = target; node; node = node.parentElement) {
        if (node === document.body || node === document.documentElement) break;
        if (node instanceof HTMLElement && scrollsDown(node)) found.push(node);
        if (node === popup) break;
      }
      return found;
    };

    const atTop = (scrollers: HTMLElement[]) =>
      scrollers.every((scroller) => scroller.scrollTop <= 0);

    const clearDrag = () => {
      popup.removeAttribute(DRAGGING_ATTRIBUTE);
      popup.style.removeProperty("--sheet-drag-y");
      const overlay = overlayOf();
      overlay?.removeAttribute(DRAGGING_ATTRIBUTE);
      overlay?.style.removeProperty("--sheet-drag-progress");
    };

    // A claimed drag must not activate the control under the finger: the
    // browser can still synthesize its click a few frames after the release.
    // The guard closes on the next touch, on the click it swallows or on its
    // own timeout, so a quick legitimate tap never loses its click to the
    // drag that came before.
    const CLICK_SUPPRESS_WINDOW = 300;
    let suppressClickTimeout: number | undefined;
    // Whether the release being guarded claimed the pull.
    let guardedClaim = false;

    const stopSuppressingClick = () => {
      if (suppressClickTimeout !== undefined) {
        window.clearTimeout(suppressClickTimeout);
        suppressClickTimeout = undefined;
      }
      window.removeEventListener("click", suppressClick, true);
    };

    const suppressClick = (click: MouseEvent) => {
      if (
        !swallowsReleasedClick({
          claimed: guardedClaim,
          trusted: click.isTrusted,
        })
      )
        return;
      click.preventDefault();
      click.stopImmediatePropagation();
      // One swallowed click is the whole gesture; the next tap is its own.
      stopSuppressingClick();
    };

    // Armed only after the release settled: `onDismiss` runs inside `end`, and
    // the close-button click it fires has to pass untouched.
    const guardReleasedClick = (claimed: boolean) => {
      stopSuppressingClick();
      guardedClaim = claimed;
      window.addEventListener("click", suppressClick, true);
      suppressClickTimeout = window.setTimeout(
        stopSuppressingClick,
        CLICK_SUPPRESS_WINDOW,
      );
    };

    // The drag in flight, if any; a second finger cancels it on sight.
    let active: {
      pointerId: number;
      claimed: boolean;
      listeners: AbortController;
    } | null = null;

    const stop = () => {
      const current = active;
      active = null;
      if (!current) return;
      current.listeners.abort();
      if (popup.hasPointerCapture(current.pointerId)) {
        try {
          popup.releasePointerCapture(current.pointerId);
        } catch {
          // The pointer left with the element; nothing to release.
        }
      }
    };

    const cancel = () => {
      const claimed = active?.claimed;
      stop();
      if (claimed) clearDrag();
    };

    const onPointerDown = (event: PointerEvent) => {
      // A fresh touch is a real tap: the drag before it must not swallow
      // the tap's own click.
      stopSuppressingClick();
      if (!isOpen()) return;
      // Touch and pen pull; a mouse drag keeps its meaning for selection.
      if (event.pointerType === "mouse") return;
      if (!event.isPrimary || event.button !== 0) return;
      if (!(event.target instanceof Element) || !popup.contains(event.target))
        return;
      if (event.target.closest(INTERACTIVE_SELECTOR)) return;
      // A second finger never starts a drag; the touchmove below cancels the
      // one in flight once it sees more than one touch.
      if (active) {
        cancel();
        return;
      }
      const scrollers = scrollersFrom(event.target);
      if (!atTop(scrollers)) return;

      const pointerId = event.pointerId;
      const startX = event.clientX;
      const startY = event.clientY;
      const samples: VelocitySample[] = [];
      const listeners = new AbortController();
      const { signal } = listeners;
      const state = { pointerId, claimed: false, listeners };
      active = state;
      let height = 0;

      const record = (time: number, y: number) => {
        samples.push({ time, y });
        while (samples.length > 1 && time - samples[0].time > VELOCITY_WINDOW) {
          samples.shift();
        }
      };

      const paint = (dy: number) => {
        const offset = Math.max(0, dy);
        popup.style.setProperty("--sheet-drag-y", `${offset}px`);
        overlayOf()?.style.setProperty(
          "--sheet-drag-progress",
          String(sheetDragProgress(offset, height)),
        );
      };

      const end = (release: PointerEvent | null) => {
        if (active !== state) return;
        stop();
        if (!state.claimed) return;
        if (release) {
          const dy = Math.max(0, release.clientY - startY);
          // Clearing the drag state in the same frame hands the island back
          // its own transition: a committed close slides out from the
          // dragged offset, and the drag never lingers as an animation.
          if (
            resolveSheetDrag({
              dy,
              height,
              velocity: trailingVelocity(samples),
            })
          ) {
            clearDrag();
            latest.current.onDismiss();
            return;
          }
        }
        clearDrag();
      };

      window.addEventListener(
        "touchmove",
        (move) => {
          if (move.touches.length > 1) {
            end(null);
            return;
          }
          const touch = move.touches[0];
          if (!touch || !move.cancelable) return;
          const dy = touch.clientY - startY;
          // Claim the pull before the browser can turn it into a scroll: only
          // a downward move while every scroller sits at its top edge. An
          // upward move keeps native scrolling untouched.
          if (
            dy > 0 &&
            dy > Math.abs(touch.clientX - startX) &&
            atTop(scrollers)
          ) {
            move.preventDefault();
          }
        },
        { passive: false, signal },
      );

      window.addEventListener(
        "pointermove",
        (move) => {
          if (move.pointerId !== pointerId) return;
          if (move.buttons === 0) {
            end(null);
            return;
          }
          record(move.timeStamp, move.clientY);
          const dy = move.clientY - startY;
          if (state.claimed) {
            paint(dy);
            return;
          }
          const dx = move.clientX - startX;
          if (
            dy > CLAIM_DISTANCE &&
            dy > Math.abs(dx) * CLAIM_DOMINANCE &&
            atTop(scrollers)
          ) {
            state.claimed = true;
            height = popup.getBoundingClientRect().height;
            try {
              popup.setPointerCapture(pointerId);
            } catch {
              // The pointer already ended; the release settles the drag.
            }
            popup.setAttribute(DRAGGING_ATTRIBUTE, "true");
            overlayOf()?.setAttribute(DRAGGING_ATTRIBUTE, "true");
            paint(dy);
          }
        },
        { signal },
      );

      window.addEventListener(
        "pointerup",
        (up) => {
          if (up.pointerId !== pointerId) return;
          record(up.timeStamp, up.clientY);
          end(up);
          // Armed after the release settled: a committed drag has already
          // clicked the dialog's own close button from `onDismiss`, and that
          // programmatic click must be behind us before the guard exists.
          guardReleasedClick(state.claimed);
        },
        { signal },
      );

      window.addEventListener(
        "pointercancel",
        (cancelled) => {
          if (cancelled.pointerId === pointerId) end(null);
        },
        { signal },
      );

      popup.addEventListener(
        "lostpointercapture",
        (lost) => {
          if (
            lost instanceof PointerEvent &&
            lost.pointerId === pointerId &&
            state.claimed
          ) {
            end(null);
          }
        },
        { signal },
      );

      window.addEventListener("blur", () => end(null), { signal });

      window.addEventListener(
        "keydown",
        (key) => {
          // Escape abandons a claimed pull outright: the pinned state leaves
          // the island and its backdrop at once, even on a kept-mounted popup
          // that no longer receives pointer events. Before the pull is
          // claimed the key still belongs to the dialog and must close it.
          if (key.key !== "Escape" || !escapeAbandonsDrag(state.claimed))
            return;
          key.preventDefault();
          key.stopPropagation();
          cancel();
        },
        { capture: true, signal },
      );
    };

    popup.addEventListener("pointerdown", onPointerDown);

    return () => {
      popup.removeEventListener("pointerdown", onPointerDown);
      cancel();
      stopSuppressingClick();
    };
  }, [enabled, sheet]);

  return setSheet;
}
