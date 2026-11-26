/**
 * Runs a follow-up write after the observer delivery pass that asked for it.
 *
 * A `ResizeObserver` callback that writes layout can resize the element the
 * same observer watches. The browser then re-runs the callback in one frame
 * and reports "ResizeObserver loop completed with undelivered notifications",
 * dropping whatever it could not deliver. The frame still runs before paint,
 * so a write scheduled here lands in the same visual update. Writes are
 * coalesced: several observations before the frame cost one write.
 */
export function createLayoutFrame(write: () => void) {
  let frame: number | null = null;
  return {
    schedule() {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        write();
      });
    },
    cancel() {
      if (frame === null) return;
      cancelAnimationFrame(frame);
      frame = null;
    },
  };
}
