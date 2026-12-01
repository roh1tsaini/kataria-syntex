import { useLayoutEffect, useRef, type RefObject } from "react";
import { createLayoutFrame } from "@/ui/lib/layout-frame";

/**
 * Extra state a scroller keeps beside its remembered sideways offset, such as
 * the sticky-column shade a wide table draws at its first column's edge.
 */
export type HorizontalScrollRestoreOptions = {
  /**
   * Elements whose own size change needs another pass, such as the table
   * inside a viewport that keeps its width while its columns change.
   */
  observe?: (element: HTMLElement) => readonly Element[] | null;
  /** Runs in each observer pass, before a reveal restores the offset. */
  onLayout?: (element: HTMLElement, visible: boolean) => void;
  /** Runs on passive scroll and after each observer pass. */
  onScroll?: (element: HTMLElement) => void;
};

/**
 * Keeps a wide scroller's sideways offset while it is visible and puts it back
 * the first time a hidden work pane regains width, so wide tables and Kanban
 * boards keep their place across work-tab switches. A pane hidden behind
 * `.shell-tab-pane[hidden]` reports `clientWidth` 0 and can drop its native
 * `scrollLeft` before it reopens.
 */
export function useHorizontalScrollRestore(
  ref: RefObject<HTMLElement | null>,
  options: HorizontalScrollRestoreOptions = {},
) {
  const scrollLeft = useRef(0);
  const current = useRef(options);
  useLayoutEffect(() => {
    current.current = options;
  });

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Hidden work pages can lose their native sideways offset before they
    // reopen, so it is remembered while visible and restored on reveal.
    let visible = false;
    // The scroll handler reads no layout: the observer caches the width it
    // needs so a sideways scroll only touches scrollLeft.
    let width = 0;
    const sync = () => {
      width = element.clientWidth;
      if (!width) {
        visible = false;
        return;
      }
      current.current.onLayout?.(element, visible);
      if (!visible) {
        if (scrollLeft.current) element.scrollLeft = scrollLeft.current;
        visible = true;
      }
      current.current.onScroll?.(element);
    };
    const remember = () => {
      if (visible && width) {
        scrollLeft.current = element.scrollLeft;
        current.current.onScroll?.(element);
      }
    };
    // A pass can add or remove this scroller's own scrollbar, which resizes
    // the box the observer watches. Doing that inside the callback makes the
    // browser report a resize loop, so the write waits for the next frame; it
    // still lands before paint.
    const frame = createLayoutFrame(sync);
    sync();
    const observer = new ResizeObserver(frame.schedule);
    observer.observe(element);
    for (const target of current.current.observe?.(element) ?? []) {
      observer.observe(target);
    }
    element.addEventListener("scroll", remember, { passive: true });
    return () => {
      observer.disconnect();
      frame.cancel();
      element.removeEventListener("scroll", remember);
    };
  }, [ref]);
}
