import { useEffect, type RefObject } from "react";

/** How far a finger travels before the page decides which way it is going. */
const PAGE_SWIPE_SLOP = 10;
/** How far a right swipe travels to open the menu. From the middle of the page
 *  a thumb has little room, so half the menu's width would be out of reach. */
const PAGE_SWIPE_OPEN = 70;

/** True where a sideways drag already has a job of its own. */
function ownsSidewaysDrag(target: EventTarget | null, page: HTMLElement) {
  if (!(target instanceof Element)) return true;
  // Text being typed keeps its cursor and selection drags; a slider its thumb.
  const field = target.closest('input, textarea, [contenteditable="true"]');
  if (
    field &&
    (field === document.activeElement || field.matches("[type=range]"))
  )
    return true;
  for (
    let node: Element | null = target;
    node && node !== page;
    node = node.parentElement
  ) {
    // A strip that is already scrolled takes the drag back to its start first.
    if (node.scrollLeft > 0) return true;
  }
  return false;
}

/**
 * Opens the menu from a right swipe that starts anywhere on the page.
 * The page watches the finger and, once the drag is clearly sideways, replays it
 * on the drawer's own swipe area. Taps still work.
 */
export function PageSwipe({
  pageRef,
  areaRef,
  isOpenRef,
}: {
  pageRef: RefObject<HTMLDivElement | null>;
  areaRef: RefObject<HTMLDivElement | null>;
  isOpenRef: RefObject<boolean>;
}) {
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    let start: Touch | null = null;
    let handedOver = false;
    let shift = 0;
    let lastX = 0;
    let goingRight = false;
    const replay = (type: string, touch: Touch, x = touch.clientX - shift) => {
      const area = areaRef.current;
      if (!area) return;
      const copy = new Touch({
        identifier: touch.identifier,
        target: area,
        // The drawer refuses a swipe that lands on a button or a strip, so the
        // copy starts on its own empty edge and keeps the same distances.
        clientX: x,
        clientY: touch.clientY,
      });
      const live = type === "touchend" || type === "touchcancel" ? [] : [copy];
      area.dispatchEvent(
        new TouchEvent(type, {
          bubbles: true,
          cancelable: true,
          touches: live,
          targetTouches: live,
          changedTouches: [copy],
        }),
      );
    };
    const onStart = (event: TouchEvent) => {
      handedOver = false;
      start =
        event.touches.length === 1 &&
        !isOpenRef.current &&
        !event.defaultPrevented &&
        !ownsSidewaysDrag(event.target, page)
          ? (event.touches[0] ?? null)
          : null;
    };
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!start || !touch) return;
      if (!handedOver) {
        const dx = touch.clientX - start.clientX;
        const dy = Math.abs(touch.clientY - start.clientY);
        if (Math.max(Math.abs(dx), dy) < PAGE_SWIPE_SLOP) return;
        // Up, down or left belongs to the page; the browser may also have
        // started scrolling already, and then the move cannot be taken over.
        if (dx < dy * 1.5 || !event.cancelable) {
          start = null;
          return;
        }
        handedOver = true;
        lastX = start.clientX;
        shift = touch.clientX - 1;
        // From here, not from the first touch, so the panel never jumps.
        replay("touchstart", touch);
      }
      event.preventDefault();
      if (touch.clientX !== lastX) goingRight = touch.clientX > lastX;
      lastX = touch.clientX;
      replay("touchmove", touch);
    };
    const onEnd = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      if (handedOver && touch) {
        // The finger moved the panel, so its release is not a tap.
        if (event.cancelable) event.preventDefault();
        // Far enough and still going right counts as open, also after a pause.
        // The drawer opens on half its width or on speed, so the release leaves
        // with a last 3px nudge, too small to see.
        const x = touch.clientX - shift;
        if (
          event.type === "touchend" &&
          goingRight &&
          start &&
          touch.clientX - start.clientX >= PAGE_SWIPE_OPEN
        ) {
          replay("touchmove", touch, x + 1);
          replay("touchmove", touch, x + 3);
        }
        replay(event.type, touch);
      }
      start = null;
      handedOver = false;
    };
    page.addEventListener("touchstart", onStart, { passive: true });
    page.addEventListener("touchmove", onMove, { passive: false });
    page.addEventListener("touchend", onEnd);
    page.addEventListener("touchcancel", onEnd);
    return () => {
      page.removeEventListener("touchstart", onStart);
      page.removeEventListener("touchmove", onMove);
      page.removeEventListener("touchend", onEnd);
      page.removeEventListener("touchcancel", onEnd);
    };
  }, [pageRef, areaRef, isOpenRef]);
  return null;
}

/**
 * An edge swipe opens the menu before its first move is applied. The panel and
 * scrim stay closed for that moment, so they never start sliding by themselves
 * and the finger picks the panel up from the window's edge.
 */
export function holdUntilSwiped(...parts: (HTMLElement | null)[]) {
  const panel = parts[0];
  if (!panel) return;
  const release = () => {
    observer.disconnect();
    for (const type of ends) window.removeEventListener(type, release, true);
    for (const part of parts) part?.removeAttribute("data-swipe-hold");
  };
  const ends = ["pointerup", "pointercancel", "touchend", "touchcancel"];
  const observer = new MutationObserver(() => {
    if (panel.hasAttribute("data-swiping")) release();
  });
  for (const part of parts) part?.setAttribute("data-swipe-hold", "");
  observer.observe(panel, { attributeFilter: ["data-swiping"] });
  for (const type of ends) window.addEventListener(type, release, true);
}
