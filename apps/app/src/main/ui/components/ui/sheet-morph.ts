import {
  createContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { getMotionTiming } from "@/ui/lib/motion";

type SheetChoice = {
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

/**
 * Refit an open sheet before a change to its content can paint at a new size,
 * and keep it above a soft keyboard through `--sheet-keyboard-inset`.
 */
export function useSheetResizeMotion(enabled: boolean) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!enabled || !element) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const height = () => element.getBoundingClientRect().height;
    const isOpen = () => !element.hidden && element.hasAttribute("data-open");
    let target = isOpen() ? height() : null;
    let animation: Animation | null = null;

    function reset() {
      animation?.cancel();
      animation = null;
      target = isOpen() ? height() : null;
    }

    const content = new MutationObserver(() => {
      if (!isOpen() || reducedMotion.matches) {
        reset();
        return;
      }

      const displayed = height();
      const previous = target;
      const running = animation?.playState === "running" ? animation : null;
      if (running?.effect) {
        // Measure the natural size without restarting an unchanged animation.
        const effect = running.effect;
        running.effect = null;
        target = height();
        running.effect = effect;
      } else {
        target = displayed;
      }
      if (previous === null || Math.abs(target - previous) < 1) return;

      const from = running ? displayed : previous;
      animation?.cancel();
      animation = null;
      if (Math.abs(target - from) < 1) return;

      const next = element.animate(
        [{ height: `${from}px` }, { height: `${target}px` }],
        { ...getMotionTiming("enter"), fill: "backwards" },
      );
      animation = next;
      next.onfinish = () => {
        if (animation === next) animation = null;
      };
    });
    content.observe(element, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["data-open", "data-choosing", "hidden"],
    });

    // Font and viewport changes update the resting size without animating.
    const size = new ResizeObserver(() => {
      if (!animation) target = isOpen() ? height() : null;
    });
    size.observe(element);
    window.addEventListener("resize", reset);
    reducedMotion.addEventListener("change", reset);

    // A soft keyboard that overlays the page shrinks only the visual
    // viewport. Lift the island above it so the focused field stays visible.
    const viewport = window.visualViewport;
    const liftAboveKeyboard = () => {
      if (!viewport) return;
      // Pinch zoom also shrinks the visual viewport; only a keyboard counts.
      const covered =
        viewport.scale > 1.01
          ? 0
          : Math.max(
              0,
              Math.round(
                window.innerHeight - viewport.height - viewport.offsetTop,
              ),
            );
      if (covered > 0)
        element.style.setProperty("--sheet-keyboard-inset", `${covered}px`);
      else element.style.removeProperty("--sheet-keyboard-inset");
    };
    liftAboveKeyboard();
    viewport?.addEventListener("resize", liftAboveKeyboard);
    viewport?.addEventListener("scroll", liftAboveKeyboard);

    return () => {
      content.disconnect();
      size.disconnect();
      window.removeEventListener("resize", reset);
      reducedMotion.removeEventListener("change", reset);
      viewport?.removeEventListener("resize", liftAboveKeyboard);
      viewport?.removeEventListener("scroll", liftAboveKeyboard);
      element.style.removeProperty("--sheet-keyboard-inset");
      animation?.cancel();
    };
  }, [enabled, element]);

  return setElement;
}
