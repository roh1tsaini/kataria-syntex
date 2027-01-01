import { createLayoutFrame } from "./layout-frame";

/** Downward travel the page needs before the action folds. */
const FOLD_TRAVEL = 24;
/** Scroll offset the page needs before the action may fold. */
const FOLD_TOP = 48;
/** Upward travel that unfolds the action again. */
const UNFOLD_TRAVEL = 16;
/** Scroll offset treated as the top of the page. */
const TOP = 24;
/** Content overflow, in pixels, a page needs before the action may fold. */
const MIN_OVERFLOW = 72;

/**
 * Folds the floating phone action into an icon circle on a deliberate scroll
 * down, and opens it on any scroll up, near the top, or when the page can no
 * longer scroll. A pause keeps the shape, so reading never makes it bounce.
 * The state is written on `host`, the slot the action is portaled into.
 */
export function foldWhileScrolling(container: HTMLElement, host: HTMLElement) {
  let lastTop = container.scrollTop;
  // Travel since the last turn, so a slow drag of a pixel or two per event
  // still crosses the thresholds.
  let travel = 0;
  let canScroll = false;

  const fold = (folded: boolean) => {
    travel = 0;
    if (folded) host.dataset.scrollDirection = "down";
    else delete host.dataset.scrollDirection;
  };
  const onScroll = () => {
    const top = container.scrollTop;
    const delta = top - lastTop;
    lastTop = top;
    if (delta !== 0)
      travel = Math.sign(delta) === Math.sign(travel) ? travel + delta : delta;
    if (top <= TOP || !canScroll || travel < -UNFOLD_TRAVEL) fold(false);
    else if (travel > FOLD_TRAVEL && top > FOLD_TOP) fold(true);
  };
  // Measured when a size changes, never while scrolling.
  const measure = () => {
    canScroll = container.scrollHeight > container.clientHeight + MIN_OVERFLOW;
    lastTop = container.scrollTop;
    if (lastTop <= TOP || !canScroll) fold(false);
  };
  const layoutFrame = createLayoutFrame(measure);
  const resize = new ResizeObserver(layoutFrame.schedule);

  fold(false);
  measure();
  container.addEventListener("scroll", onScroll, { passive: true });
  resize.observe(container);
  const main = container.firstElementChild;
  if (main) resize.observe(main, { box: "border-box" });
  const stage = container.querySelector(".shell-page-stage");
  if (stage) resize.observe(stage);
  return () => {
    container.removeEventListener("scroll", onScroll);
    resize.disconnect();
    layoutFrame.cancel();
    fold(false);
  };
}
