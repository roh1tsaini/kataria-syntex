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

/** Inputs that take typing, where a shrinking list is not a view switch. */
const TYPING_INPUT_TYPES = new Set([
  "text",
  "search",
  "email",
  "number",
  "password",
  "tel",
  "url",
]);

/** True while a field inside the sheet holds the caret and takes typing. */
function isTypingIn(element: HTMLElement): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !element.contains(active))
    return false;
  if (active instanceof HTMLTextAreaElement) return true;
  if (active instanceof HTMLInputElement)
    return TYPING_INPUT_TYPES.has(active.type);
  return active.isContentEditable;
}

/** True when a swap replaced elements rather than only text inside them. */
function swappedElements(records: MutationRecord[]): boolean {
  for (const record of records) {
    const { addedNodes, removedNodes } = record;
    for (let index = 0; index < addedNodes.length; index += 1) {
      if (addedNodes[index]?.nodeType === Node.ELEMENT_NODE) return true;
    }
    for (let index = 0; index < removedNodes.length; index += 1) {
      if (removedNodes[index]?.nodeType === Node.ELEMENT_NODE) return true;
    }
  }
  return false;
}

/**
 * Only a change the person makes to the sheet's structure - switching step or
 * mode, or swapping one view for another - resizes it with motion. Typing in a
 * field filters a list and swaps text without morphing the island under the
 * keyboard.
 */
function changedStructure(records: MutationRecord[], element: HTMLElement) {
  if (records.some((record) => record.type === "attributes")) return true;
  if (isTypingIn(element)) return false;
  return swappedElements(records);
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
    let unlock = 0;

    function reset() {
      if (unlock) cancelAnimationFrame(unlock);
      unlock = 0;
      animation?.cancel();
      animation = null;
      target = isOpen() ? height() : null;
    }

    function morph() {
      if (!element) return;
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
        if (animation !== next) return;
        animation = null;
        // The resting size may have moved under the animation (a list that
        // filtered while it ran), so read it back for the next switch.
        target = isOpen() ? height() : null;
      };
    }

    // One morph per frame: further structural changes wait for the next read.
    function schedule() {
      if (unlock) return;
      unlock = requestAnimationFrame(() => {
        unlock = 0;
      });
      morph();
    }

    const content = new MutationObserver((records) => {
      if (!isOpen() || reducedMotion.matches) {
        reset();
        return;
      }
      if (!changedStructure(records, element)) {
        // Typing resizes the sheet without motion; keep the resting size so
        // the next step switch starts from what is on screen.
        if (!animation) target = height();
        return;
      }
      schedule();
    });
    content.observe(element, {
      subtree: true,
      childList: true,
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
      if (unlock) cancelAnimationFrame(unlock);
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
