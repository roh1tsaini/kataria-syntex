import { useEffect, useRef } from "react";
import { getMotionTiming, reducedMotionList } from "@/ui/lib/motion";

/** Repeating rows staff add inside an entry form: wide entry table rows and
 *  phone row summaries. */
const ADDED_ROW = "form .entry-row, form .row-summary";

/**
 * Rows that staff remove from an open form fade and shrink out before the
 * state update drops them, so the rows below move once instead of jumping up.
 * Resolves when the row has finished leaving, and at once under reduced motion
 * or when the exit timing is zero.
 */
export async function animateRowRemoval(
  element: HTMLElement | null | undefined,
): Promise<void> {
  if (!element || typeof element.animate !== "function") return;
  if (reducedMotionList()?.matches) return;
  const { duration, easing } = getMotionTiming("exit");
  if (duration === 0) return;
  const leaving = element.animate(
    [
      { opacity: 1, transform: "none" },
      { opacity: 0, transform: "scale(0.985)" },
    ],
    // Hold the faded row until the state update removes it.
    { duration, easing, fill: "forwards" },
  );
  try {
    await leaving.finished;
    // A form may keep the element for another row, such as a blank last one.
    // Letting go of the fade after that update means it never stays invisible.
    requestAnimationFrame(() => requestAnimationFrame(() => leaving.cancel()));
  } catch {
    // A cancelled animation means the row already left; nothing to wait for.
  }
}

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
    // Rows rendered with the form's first frames are its starting state.
    let ready = false;
    const frame = requestAnimationFrame(() => {
      ready = true;
    });
    const observer = new MutationObserver((records) => {
      if (!ready || reducedMotionList()?.matches) return;
      // The observer watches the whole page root, and a virtualized register
      // mounts and unmounts its windowed rows on every scroll frame. Only a
      // row inserted inside a form can match ADDED_ROW, so a record whose
      // target has no form ancestor allocates nothing. `closest` walks the
      // selector, never the layout, so this forces no style or layout read.
      if (
        !records.some(
          (record) =>
            record.target instanceof Element &&
            record.target.closest("form") !== null,
        )
      )
        return;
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
