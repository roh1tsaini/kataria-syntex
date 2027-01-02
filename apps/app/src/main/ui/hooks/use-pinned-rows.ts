import { useLayoutEffect, useRef, type RefObject } from "react";
import { nearestScrollContainer } from "@/ui/lib/scroll-container";

const PINNED_HEIGHT = "--register-pin-h";

/** What follows the controls, past the cap that only draws the card's edge. */
function listAfter(tools: Element | null): Element | null {
  const next = tools?.nextElementSibling ?? null;
  return next?.classList.contains("register-cap")
    ? next.nextElementSibling
    : next;
}

/**
 * The part of a list page that stays in place while the list scrolls. Its
 * height goes onto the page's scroller, where the heading row, the edge fade
 * and the focus clearance read it. It is written when the part changes size,
 * never while the page scrolls.
 *
 * A new `criteriaKey` is another list or other criteria. Its first row then stands
 * right under the pinned part, however far down the old one was read.
 */
export function usePinnedRows(
  phone: boolean,
  criteriaKey?: string,
): RefObject<HTMLDivElement | null> {
  const pinned = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = pinned.current;
    const page = nearestScrollContainer(element);
    if (!element || !page) return;
    let written = 0;
    const write = (size: number) => {
      const height = Math.round(size * 100) / 100;
      // A hidden tab keeps its page as it was left.
      if (height === written || (height === 0 && !page.clientHeight)) return;
      written = height;
      if (height) page.style.setProperty(PINNED_HEIGHT, `${height}px`);
      else page.style.removeProperty(PINNED_HEIGHT);
    };
    write(element.getBoundingClientRect().height);
    const resize = new ResizeObserver(([entry]) => {
      const size = entry?.borderBoxSize[0];
      if (size) write(size.blockSize);
    });
    resize.observe(element, { box: "border-box" });
    return () => {
      resize.disconnect();
      page.style.removeProperty(PINNED_HEIGHT);
    };
  }, [phone]);

  const shownKey = useRef(criteriaKey);
  useLayoutEffect(() => {
    if (shownKey.current === criteriaKey) return;
    shownKey.current = criteriaKey;
    const element = pinned.current;
    const page = nearestScrollContainer(element);
    const list = listAfter(element?.closest(".register-tools") ?? null);
    if (!element || !page || !list || page.scrollTop <= 0) return;
    const over =
      element.getBoundingClientRect().bottom - list.getBoundingClientRect().top;
    if (over <= 0) return;
    page.scrollTop -= over;
    // The browser tells of it a frame later. The list measures its new rows
    // before that, and would scroll back to where it last knew the page was.
    page.dispatchEvent(new Event("scroll"));
  }, [criteriaKey]);
  return pinned;
}
