import { useCallback, useLayoutEffect, useRef } from "react";
import { createLayoutFrame } from "@/ui/lib/layout-frame";

const ACTIVE_CHIP_SELECTOR =
  '.section-chip:is([aria-current="page"], [aria-selected="true"], [aria-pressed="true"])';

function updateScrollFade(container: HTMLElement) {
  const maxScroll = container.scrollWidth - container.clientWidth;
  if (maxScroll <= 1) {
    container.removeAttribute("data-fade-start");
    container.removeAttribute("data-fade-end");
    return;
  }
  const left = Math.abs(container.scrollLeft);
  if (left > 1) container.setAttribute("data-fade-start", "");
  else container.removeAttribute("data-fade-start");
  if (left < maxScroll - 1) container.setAttribute("data-fade-end", "");
  else container.removeAttribute("data-fade-end");
}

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
  const reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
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
 * without scrolling the page vertically, and marks edges with remaining chips
 * so CSS can draw a soft fade only where overflow exists.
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
    updateScrollFade(node);
    mountedForNode.current = true;

    // Chip widths settle after fonts load and the page finishes laying out, so
    // keep the selected chip in view until the person scrolls the row.
    let touched = false;
    const onTouch = () => {
      touched = true;
    };
    const onScroll = () => updateScrollFade(node);
    // Keyboard focus moves independently of the row's own scrolling, so a
    // chip tabbed to can sit clipped under the edge fade. It is brought in
    // without animation, without touching the page vertically and without
    // counting as the person scrolling the row.
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const chip = target.closest<HTMLElement>(".section-chip");
      if (!chip || !node.contains(chip)) return;
      scrollChipIntoView(node, chip, false);
      updateScrollFade(node);
    };
    node.addEventListener("scroll", onScroll, { passive: true });
    node.addEventListener("focusin", onFocusIn);
    node.addEventListener("pointerdown", onTouch, { passive: true });
    node.addEventListener("wheel", onTouch, { passive: true });
    const layoutFrame = createLayoutFrame(() => {
      if (!touched) scrollActiveChipIntoView(node, false);
      updateScrollFade(node);
    });
    layoutFrame.schedule();
    const removeListeners = () => {
      layoutFrame.cancel();
      node.removeEventListener("scroll", onScroll);
      node.removeEventListener("focusin", onFocusIn);
      node.removeEventListener("pointerdown", onTouch);
      node.removeEventListener("wheel", onTouch);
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
    updateScrollFade(node);
    mountedForNode.current = true;
  }, [activeKey]);

  return setRef;
}
