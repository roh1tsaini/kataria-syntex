import { flushSync } from "react-dom";
import { reducedMotionList } from "@/ui/lib/motion";

type ViewTransitionLike = { finished: Promise<void> };
type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => ViewTransitionLike;
};

let latest = 0;

/**
 * Turns a view window into its page, or back, as one surface that changes size.
 * The browser holds a picture of both and moves between them, so nothing is
 * laid out on the way and no text is stretched (`work-window.css`). Without
 * that support, or with reduced motion, the change is simply there.
 */
export function morphViewSize(update: () => void) {
  const start = (document as ViewTransitionDocument).startViewTransition;
  if (
    typeof start !== "function" ||
    document.hidden ||
    reducedMotionList()?.matches
  ) {
    flushSync(update);
    return;
  }
  const root = document.documentElement;
  const token = ++latest;
  root.setAttribute("data-view-morph", "");
  const done = () => {
    // A second press takes over from the first, which must not end its motion.
    if (token === latest) root.removeAttribute("data-view-morph");
  };
  start.call(document, () => flushSync(update)).finished.then(done, done);
}
