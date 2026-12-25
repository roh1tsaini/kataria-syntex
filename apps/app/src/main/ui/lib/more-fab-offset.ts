import { useLayoutEffect, type RefObject } from "react";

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
      const capsuleRight = parseFloat(style.right);
      const capsuleWidth = parseFloat(style.width);
      const right =
        Number.isFinite(capsuleRight) && Number.isFinite(capsuleWidth)
          ? capsuleRight + capsuleWidth + 8
          : Math.max(
              0,
              window.innerWidth - capsule.getBoundingClientRect().left + 8,
            );
      trigger.style.setProperty("--more-fab-right", `${right}px`);
    };
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(update);
    };
    const resize = new ResizeObserver(schedule);
    update();
    const mutation = new MutationObserver(schedule);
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
