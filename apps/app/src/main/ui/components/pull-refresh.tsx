import { useEffect, useRef, type RefObject } from "react";
import { RotateCw } from "lucide-react";
import { hapticTap } from "@/lib/platform";
import { appQueryClient } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { hasOpenWorkDialog } from "@/ui/lib/overlay-registry";
import { hasPendingSave } from "@/ui/lib/save-guard";
import "./pull-refresh.css";

/** How far a finger travels before the page decides which way it is going. */
const SLOP = 10;
/** How far it travels from there until letting go refreshes. */
const PULL = 110;
/** A pull goes on a little past that point, ever more slowly. */
const MOST = 1.4;

/** True where a pull down must leave what is on screen alone. */
function isBusy(target: Element) {
  const field = target.closest('input, textarea, [contenteditable="true"]');
  return (
    hasPendingSave() ||
    hasOpenWorkDialog() ||
    (field !== null && field === document.activeElement) ||
    // Settings and entry forms hold what somebody is typing.
    target.closest("[data-settings-page]") !== null ||
    Boolean(target.closest("[data-work-page]")?.querySelector("form"))
  );
}

/** Reads again what the page shows. Each page reports its own failed read. */
async function refreshPage() {
  await Promise.allSettled([
    appQueryClient.refetchQueries({ type: "active" }),
    useMasters.getState().load(true),
  ]);
}

/**
 * Pulling a phone page down from its top reads its records again. Only the
 * small circle moves, over the rows: the page itself stands still, as it does
 * in every scroll. The circle follows the finger by transform alone.
 */
export function PullRefresh({
  pageRef,
  isOpenRef,
}: {
  pageRef: RefObject<HTMLDivElement | null>;
  /** The side menu, which has the touches while it is open. */
  isOpenRef: RefObject<boolean>;
}) {
  const circleRef = useRef<HTMLDivElement>(null);
  const wordsRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const page = pageRef.current;
    const circle = circleRef.current;
    const words = wordsRef.current;
    if (!page || !circle || !words) return;
    let start: { x: number; y: number; scroller: Element } | null = null;
    let pulling = false;
    let share = 0;
    let refreshing = false;
    let mounted = true;

    const show = (next: number) => {
      const ready = next >= 1;
      if (ready && share < 1) hapticTap();
      share = next;
      circle.style.setProperty("--pull", next.toFixed(3));
      circle.toggleAttribute("data-ready", ready);
    };
    const rest = () => {
      circle.dataset.state = "rest";
      share = 0;
      circle.style.setProperty("--pull", "0");
      circle.removeAttribute("data-ready");
    };
    const onStart = (event: TouchEvent) => {
      if (pulling) rest();
      start = null;
      pulling = false;
      const touch = event.touches[0];
      const { target } = event;
      if (
        event.touches.length !== 1 ||
        !touch ||
        refreshing ||
        isOpenRef.current ||
        !(target instanceof Element)
      )
        return;
      const scroller = target.closest(".shell-scroll");
      if (!scroller || scroller.scrollTop > 0 || isBusy(target)) return;
      start = { x: touch.clientX, y: touch.clientY, scroller };
    };
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!start || !touch) return;
      if (event.touches.length > 1) return onCancel();
      const down = touch.clientY - start.y;
      if (!pulling) {
        const across = Math.abs(touch.clientX - start.x);
        if (Math.max(across, Math.abs(down)) < SLOP) return;
        // Up, or sideways, belongs to the list, the chips or the menu.
        if (down < across * 1.5 || start.scroller.scrollTop > 0) {
          start = null;
          return;
        }
        pulling = true;
        // Right under what stands still at the top. Read once for each pull.
        const pinned = start.scroller.querySelector(".phone-pinned");
        const top = Math.max(
          start.scroller.getBoundingClientRect().top,
          page.querySelector(".mobile-shell-header")?.getBoundingClientRect()
            .bottom ?? 0,
          pinned?.getBoundingClientRect().bottom ?? 0,
        );
        circle.style.setProperty("--pull-top", `${Math.round(top)}px`);
        circle.dataset.state = "pull";
      }
      if (event.cancelable) event.preventDefault();
      const travel = Math.max(0, down - SLOP) / PULL;
      show(travel <= 1 ? travel : 1 + (MOST - 1) * (1 - 1 / (1 + travel - 1)));
    };
    const onCancel = () => {
      if (pulling) rest();
      start = null;
      pulling = false;
    };
    const onEnd = (event: TouchEvent) => {
      if (!pulling) {
        start = null;
        return;
      }
      // The finger moved the circle, so its release is not a tap.
      if (event.cancelable) event.preventDefault();
      if (share < 1) return onCancel();
      start = null;
      pulling = false;
      refreshing = true;
      circle.dataset.state = "load";
      circle.style.setProperty("--pull", "1");
      words.textContent = "Refreshing";
      void refreshPage().finally(() => {
        refreshing = false;
        if (!mounted) return;
        words.textContent = "";
        rest();
      });
    };
    page.addEventListener("touchstart", onStart, { passive: true });
    page.addEventListener("touchmove", onMove, { passive: false });
    page.addEventListener("touchend", onEnd);
    page.addEventListener("touchcancel", onCancel);
    return () => {
      mounted = false;
      page.removeEventListener("touchstart", onStart);
      page.removeEventListener("touchmove", onMove);
      page.removeEventListener("touchend", onEnd);
      page.removeEventListener("touchcancel", onCancel);
    };
  }, [pageRef, isOpenRef]);
  return (
    <>
      <div
        ref={circleRef}
        className="pull-refresh"
        data-state="rest"
        aria-hidden="true"
      >
        <RotateCw />
      </div>
      <span ref={wordsRef} role="status" className="sr-only" />
    </>
  );
}
