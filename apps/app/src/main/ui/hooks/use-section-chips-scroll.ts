import { useCallback, useLayoutEffect, useRef } from "react";
import { createLayoutFrame } from "@/ui/lib/layout-frame";
import { reducedMotionList } from "@/ui/lib/motion";

const ACTIVE_CHIP_SELECTOR =
  '.section-chip:is([aria-current="page"], [aria-selected="true"], [aria-pressed="true"])';

function readInlinePadding(
  style: CSSStyleDeclaration,
  edge: "start" | "end",
): number {
  const scrollPad = parseFloat(
    style.getPropertyValue(`scroll-padding-inline-${edge}`),
  );
  if (Number.isFinite(scrollPad)) return scrollPad;
  const pad = parseFloat(style.getPropertyValue(`padding-inline-${edge}`));
  return Number.isFinite(pad) ? pad : 0;
}

function scrollChipIntoView(
  container: HTMLElement,
  chip: HTMLElement,
  animate: boolean,
) {
  if (container.clientWidth <= 0) return;
  const maxScroll = container.scrollWidth - container.clientWidth;
  if (maxScroll <= 1) return;

  const containerRect = container.getBoundingClientRect();
  const chipRect = chip.getBoundingClientRect();
  const style = getComputedStyle(container);
  const padStart = readInlinePadding(style, "start");
  const padEnd = readInlinePadding(style, "end");
  const visibleStart = containerRect.left + padStart;
  const visibleEnd = containerRect.right - padEnd;

  // Align a hidden chip's start with the row's start: chips snap to their
  // start, so any other position would be pulled back by scroll snapping.
  const hidden =
    chipRect.left < visibleStart - 0.5 || chipRect.right > visibleEnd + 0.5;
  const delta = hidden ? chipRect.left - visibleStart : 0;

  if (Math.abs(delta) <= 0.5) return;

  const targetLeft = Math.max(
    0,
    Math.min(maxScroll, container.scrollLeft + delta),
  );
  const reducedMotion = reducedMotionList()?.matches ?? false;
  const behavior: ScrollBehavior =
    animate && !reducedMotion ? "smooth" : "instant";

  if (typeof container.scrollTo === "function") {
    container.scrollTo({ left: targetLeft, behavior });
  } else {
    container.scrollLeft = targetLeft;
  }
}

function scrollActiveChipIntoView(container: HTMLElement, animate: boolean) {
  const active = container.querySelector<HTMLElement>(ACTIVE_CHIP_SELECTOR);
  if (!active) return;
  scrollChipIntoView(container, active, animate);
}

/**
 * Keeps a `.section-chips` strip's selected chip in view horizontally on phone
 * without scrolling the page vertically.
 */
export function useSectionChipsScroll(
  activeKey: string | number | null | undefined,
): (node: HTMLElement | null) => void {
  const nodeRef = useRef<HTMLElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const mountedForNode = useRef(false);

  const setRef = useCallback((node: HTMLElement | null) => {
    if (cleanupRef.current) {
      cleanupRef.current();
      cleanupRef.current = null;
    }
    nodeRef.current = node;
    mountedForNode.current = false;
    if (!node) return;

    scrollActiveChipIntoView(node, false);
    mountedForNode.current = true;

    // Chip widths settle after fonts load and the page finishes laying out, so
    // keep the selected chip in view until the person scrolls the row.
    let touched = false;
    let lastPointerAt = Number.NEGATIVE_INFINITY;
    const onTouch = () => {
      touched = true;
    };
    const onPointer = () => {
      lastPointerAt = performance.now();
    };
    // Keyboard focus moves independently of the row's own scrolling, so a
    // chip tabbed to can sit clipped at the row's edge. It is brought in
    // without animation and without touching the page vertically. A tap or
    // click is exempt: focus lands between pointerdown and the click, and
    // scrolling the row there moves the chip out from under the pointer, so
    // the browser retargets the click to the row and the tap is lost. The
    // selection change that follows scrolls the active chip in anyway.
    const onFocusIn = (event: FocusEvent) => {
      if (performance.now() - lastPointerAt < 1000) return;
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const chip = target.closest<HTMLElement>(".section-chip");
      if (!chip || !node.contains(chip)) return;
      scrollChipIntoView(node, chip, false);
    };
    node.addEventListener("focusin", onFocusIn);
    node.addEventListener("pointerdown", onTouch, { passive: true });
    node.addEventListener("wheel", onTouch, { passive: true });
    node.addEventListener("pointerdown", onPointer, { passive: true });
    node.addEventListener("pointerup", onPointer, { passive: true });
    const layoutFrame = createLayoutFrame(() => {
      if (!touched) scrollActiveChipIntoView(node, false);
    });
    layoutFrame.schedule();
    const removeListeners = () => {
      layoutFrame.cancel();
      node.removeEventListener("focusin", onFocusIn);
      node.removeEventListener("pointerdown", onTouch);
      node.removeEventListener("wheel", onTouch);
      node.removeEventListener("pointerdown", onPointer);
      node.removeEventListener("pointerup", onPointer);
    };

    if (typeof ResizeObserver === "undefined") {
      cleanupRef.current = removeListeners;
      return;
    }

    const observer = new ResizeObserver(layoutFrame.schedule);
    observer.observe(node);
    for (const chip of node.children) observer.observe(chip);
    cleanupRef.current = () => {
      removeListeners();
      observer.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    const node = nodeRef.current;
    if (!node) return;
    scrollActiveChipIntoView(node, mountedForNode.current);
    mountedForNode.current = true;
  }, [activeKey]);

  return setRef;
}
