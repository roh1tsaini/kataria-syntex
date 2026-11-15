import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { getMotionTiming } from "@/ui/lib/motion";

export type SheetChoice = {
  id: string;
  title: string;
  selectedLabel?: string;
  close: () => void;
};

type SheetHost = {
  open: boolean;
  slot: RefObject<HTMLDivElement | null>;
  show: (choice: SheetChoice) => void;
  hide: (id: string) => void;
};

export const SheetHostContext = createContext<SheetHost | null>(null);

export function useSheetChoiceHost(open: boolean) {
  const [choice, setChoice] = useState<SheetChoice | null>(null);
  const slot = useRef<HTMLDivElement>(null);
  const show = useCallback((next: SheetChoice) => {
    setChoice((current) =>
      current?.id === next.id &&
      current.title === next.title &&
      current.selectedLabel === next.selectedLabel
        ? current
        : next,
    );
  }, []);
  const hide = useCallback((id: string) => {
    setChoice((current) => (current?.id === id ? null : current));
  }, []);
  const context = useMemo<SheetHost>(
    () => ({ open, slot, show, hide }),
    [open, show, hide],
  );

  useEffect(() => {
    if (!open && choice) choice.close();
  }, [open, choice]);

  return { choice, slot, context };
}

/** Morph an open, content-sized form sheet when a child changes its height. */
export function useSheetResizeMotion(enabled: boolean) {
  // Dialog popups are portaled after the owning component mounts. A callback
  // ref ensures the observer attaches when that popup actually appears.
  const [element, setElement] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    if (!element || typeof ResizeObserver === "undefined") return;

    let previousHeight: number | null = null;
    let animation: Animation | null = null;
    let animationFrame: number | null = null;
    let viewportHeight = window.innerHeight;
    const observer = new ResizeObserver(() => {
      if (!element.hasAttribute("data-open")) {
        previousHeight = null;
        return;
      }
      if (animation?.playState === "running") return;

      const height = element.getBoundingClientRect().height;
      const before = previousHeight;
      const viewportChanged = viewportHeight !== window.innerHeight;
      viewportHeight = window.innerHeight;
      previousHeight = height;
      if (
        before === null ||
        Math.abs(height - before) < 2 ||
        viewportChanged ||
        element.hasAttribute("data-ending-style") ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      )
        return;

      // Starting a height animation inside ResizeObserver can trigger a resize
      // loop. Apply it in the next animation frame instead.
      if (animationFrame !== null) cancelAnimationFrame(animationFrame);
      animationFrame = requestAnimationFrame(() => {
        animationFrame = null;
        if (!element.isConnected || !element.hasAttribute("data-open")) return;
        animation = element.animate(
          [{ height: `${before}px` }, { height: `${height}px` }],
          getMotionTiming("enter"),
        );
        animation.onfinish = () => {
          animation = null;
          previousHeight = element.getBoundingClientRect().height;
        };
      });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      if (animationFrame !== null) cancelAnimationFrame(animationFrame);
      animation?.cancel();
    };
  }, [enabled, element]);

  return setElement;
}
