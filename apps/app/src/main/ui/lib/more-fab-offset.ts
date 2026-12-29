import { useLayoutEffect, type RefObject } from "react";

/** The gap between the More circle and the capsule's left edge. */
export const MORE_FAB_GAP = 8;

/**
 * The More circle's `right` offset from the capsule's live box. The capsule's
 * width follows its label, so the offset is measured from its computed right
 * and width; a capsule that has not laid out yet falls back to its measured
 * left edge.
 */
export function moreFabRightOffset(
  capsuleRight: number,
  capsuleWidth: number,
  capsuleLeft: number,
  viewportWidth: number,
): number {
  return Number.isFinite(capsuleRight) && Number.isFinite(capsuleWidth)
    ? capsuleRight + capsuleWidth + MORE_FAB_GAP
    : Math.max(0, viewportWidth - capsuleLeft + MORE_FAB_GAP);
}

/**
 * Places the phone More circle just left of the floating primary action
 * capsule. The capsule's width follows its label, so the offset is measured
 * from its live box and refreshed when the host or the capsule changes.
 */
export function useMoreFabOffset<T extends HTMLElement>(
  active: boolean,
  host: HTMLElement | null,
  triggerRef: RefObject<T | null>,
) {
  useLayoutEffect(() => {
    if (!active || !host) return;
    const trigger = triggerRef.current;
    if (!trigger) return;
    let frame = 0;
    let observed: HTMLElement | null = null;
    const update = () => {
      frame = 0;
      const capsule = host.querySelector<HTMLElement>(".page-primary-action");
      if (capsule !== observed) {
        if (observed) resize.unobserve(observed);
        observed = capsule;
        if (observed) resize.observe(observed);
      }
      if (!capsule) return;
      const style = getComputedStyle(capsule);
      const right = moreFabRightOffset(
        parseFloat(style.right),
        parseFloat(style.width),
        capsule.getBoundingClientRect().left,
        window.innerWidth,
      );
      trigger.style.setProperty("--more-fab-right", `${right}px`);
    };
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(update);
    };
    const resize = new ResizeObserver(schedule);
    update();
    // The capsule often mounts just after this circle. Answering in the same
    // task places the circle before the next paint, so it never slides over.
    const mutation = new MutationObserver(update);
    mutation.observe(host, { childList: true, subtree: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      mutation.disconnect();
      resize.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [active, host, triggerRef]);
}
