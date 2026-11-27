import { useEffect, useRef } from "react";
import { getMotionTiming } from "@/ui/lib/motion";

/** Repeating rows staff add inside an entry form: wide item cards and phone row summaries. */
const ADDED_ROW = "form .job-batch, form .row-summary";

/**
 * Rows that staff add to an open form fade and rise into place so the eye
 * lands on the new row. Rows present when the form opens, and every row under
 * reduced motion, stay still.
 */
export function useAddedRowMotion<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root || typeof MutationObserver === "undefined") return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    // Rows rendered with the form's first frames are its starting state.
    let ready = false;
    const frame = requestAnimationFrame(() => {
      ready = true;
    });
    const observer = new MutationObserver((records) => {
      if (!ready || reduced?.matches) return;
      const added = records.flatMap((record) =>
        [...record.addedNodes].filter(
          (node): node is HTMLElement =>
            node instanceof HTMLElement && node.matches(ADDED_ROW),
        ),
      );
      // Staff add one row at a time. Several rows at once means the form
      // re-rendered them (a layout switch or a reload), which stays still.
      const [row] = added;
      if (added.length !== 1 || !row) return;
      const { duration, easing } = getMotionTiming("enter");
      if (duration === 0) return;
      const rise =
        getComputedStyle(document.documentElement)
          .getPropertyValue("--space-2")
          .trim() || "0px";
      row
        .animate(
          [
            { opacity: 0, transform: `translateY(${rise})` },
            { opacity: 1, transform: "none" },
          ],
          { duration, easing },
        )
        .finished.catch(() => {});
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);
  return ref;
}
