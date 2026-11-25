import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type RefObject,
} from "react";
import { cn } from "@/ui/lib/cn";
import { getMotionTiming, useLiveReducedMotion } from "@/ui/lib/motion";

type IndicatorState = {
  element: HTMLSpanElement | null;
  rect: DOMRect | null;
  animation: Animation | null;
};
const IndicatorContext = createContext<RefObject<IndicatorState> | null>(null);

export function SlidingChoiceGroup({
  children,
  className,
  ...props
}: ComponentProps<"div">) {
  const state = useRef<IndicatorState>({
    element: null,
    rect: null,
    animation: null,
  });
  return (
    <IndicatorContext.Provider value={state}>
      <div
        data-slot="sliding-choice-group"
        className={cn("relative", className)}
        {...props}
      >
        {children}
      </div>
    </IndicatorContext.Provider>
  );
}

export function SlidingChoiceIndicator({
  active,
  className,
}: {
  active: boolean;
  className?: string;
}) {
  const state = useContext(IndicatorContext);
  const ref = useRef<HTMLSpanElement>(null);
  const reduced = useLiveReducedMotion();
  const setElement = useCallback(
    (element: HTMLSpanElement | null) => {
      if (!element && ref.current && state?.current.element === ref.current) {
        state.current.rect = ref.current.getBoundingClientRect();
      }
      ref.current = element;
    },
    [state],
  );
  useLayoutEffect(() => {
    const element = ref.current;
    if (!active || !element || !state) return;
    const group = state.current;
    if (reduced) group.animation?.cancel();
    // React may replay effects for the same node. Only a different choice
    // starts a new animation, using the old pill's position before it left.
    if (group.element === element) return;
    group.element = element;
    group.animation?.cancel();
    group.animation = null;
    const next = element.getBoundingClientRect();
    const previous = group.rect;
    if (
      previous?.width &&
      previous.height &&
      next.width &&
      next.height &&
      !reduced
    ) {
      const dx = previous.left - next.left;
      const dy = previous.top - next.top;
      group.animation = element.animate(
        [
          {
            transformOrigin: "top left",
            transform: `translate(${dx}px, ${dy}px) scale(${previous.width / next.width}, ${previous.height / next.height})`,
          },
          { transformOrigin: "top left", transform: "none" },
        ],
        getMotionTiming("enter"),
      );
    }
  }, [active, reduced, state]);
  if (!active) return null;
  return (
    <span
      ref={setElement}
      data-slot="sliding-choice-indicator"
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 -z-10 rounded-[inherit] border border-border bg-(--sliding-thumb) shadow-(--shadow-control)",
        className,
      )}
    />
  );
}
