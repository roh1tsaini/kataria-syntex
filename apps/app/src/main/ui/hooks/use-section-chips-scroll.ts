import { useCallback, useLayoutEffect, useRef } from "react";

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

function scrollActiveChipIntoView(container: HTMLElement, animate: boolean) {
  if (container.clientWidth <= 0) return;
  const maxScroll = container.scrollWidth - container.clientWidth;
  if (maxScroll <= 1) return;

  const active = container.querySelector<HTMLElement>(ACTIVE_CHIP_SELECTOR);
  if (!active) return;

  const containerRect = container.getBoundingClientRect();
  const activeRect = active.getBoundingClientRect();
  const style = getComputedStyle(container);
  const padStart = readInlinePadding(style, "start");
  const padEnd = readInlinePadding(style, "end");
  const visibleStart = containerRect.left + padStart;
  const visibleEnd = containerRect.right - padEnd;

  let delta = 0;
  if (activeRect.width > visibleEnd - visibleStart) {
    delta = activeRect.left - visibleStart;
  } else if (activeRect.left < visibleStart) {
    delta = activeRect.left - visibleStart;
  } else if (activeRect.right > visibleEnd) {
    delta = activeRect.right - visibleEnd;
  }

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

    let wasHidden = node.clientWidth <= 0;
    const onScroll = () => updateScrollFade(node);
    node.addEventListener("scroll", onScroll, { passive: true });

    if (typeof ResizeObserver === "undefined") {
      cleanupRef.current = () => {
        node.removeEventListener("scroll", onScroll);
      };
      return;
    }

    const observer = new ResizeObserver(() => {
      const hidden = node.clientWidth <= 0;
      if (wasHidden && !hidden) {
        scrollActiveChipIntoView(node, false);
      }
      wasHidden = hidden;
      updateScrollFade(node);
    });
    observer.observe(node);
    cleanupRef.current = () => {
      node.removeEventListener("scroll", onScroll);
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
