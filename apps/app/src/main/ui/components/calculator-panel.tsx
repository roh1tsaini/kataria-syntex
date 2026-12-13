import {
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Grip } from "lucide-react";
import { CalculatorSurface } from "./calculator-surface";
import { CloseButton } from "./icon-button";
import { noDragStyle } from "./title-bar";
import "./calculator-panel.css";

type Position = { x: number; y: number };
const moveStep = 16;
const movement: Record<string, Position> = {
  ArrowLeft: { x: -moveStep, y: 0 },
  ArrowRight: { x: moveStep, y: 0 },
  ArrowUp: { x: 0, y: -moveStep },
  ArrowDown: { x: 0, y: moveStep },
};

/** Moves the panel and reports where it landed. The panel's own clamp keeps the
 *  gap and safe-area room it starts with and the app bar over its top, so a
 *  drag can never park it against the window edge or under the header. */
function place(panel: HTMLElement, position: Position): Position {
  panel.style.setProperty("--calculator-panel-left", `${position.x}px`);
  panel.style.setProperty("--calculator-panel-top", `${position.y}px`);
  const style = getComputedStyle(panel);
  return {
    x: Number.parseFloat(style.left) || 0,
    y: Number.parseFloat(style.top) || 0,
  };
}

/**
 * Calculator, as the wide layouts' movable panel.
 *
 * It floats over the workspace with no scrim, so the form beside it stays
 * readable and clickable while a figure is worked out, and it carries the same
 * instrument the full-screen page paints. Only the frame differs: this one is
 * dragged by its header and nudged with the arrow keys inside the safe area.
 */
export function CalculatorPanel({
  ref,
  open,
  onClose,
}: {
  ref: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
}) {
  const title = useId();
  const moveHint = useId();
  const position = useRef<Position>(null);
  const dragOffset = useRef<Position>(null);
  const dragFrame = useRef(0);
  const pendingPosition = useRef<Position>(null);
  const historyToggleRef = useRef<HTMLButtonElement>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  // Read inside the Escape listener without re-attaching it on every toggle.
  const historyOpenRef = useRef(false);
  historyOpenRef.current = historyOpen;
  const close = useEffectEvent(onClose);

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!open || !panel) return;
    const fit = () => {
      if (position.current) place(panel, position.current);
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      // The integrated History view is the nearer surface, so it leaves first
      // and the panel stays where the person is working.
      if (historyOpenRef.current) {
        setHistoryOpen(false);
        return;
      }
      close();
    };
    fit();
    panel.focus({ preventScroll: true });
    panel.addEventListener("keydown", closeOnEscape);
    window.addEventListener("resize", fit);
    return () => {
      dragOffset.current = null;
      cancelAnimationFrame(dragFrame.current);
      dragFrame.current = 0;
      pendingPosition.current = null;
      panel.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("resize", fit);
    };
  }, [open, ref]);

  // A closed panel always comes back on its keypad, never on a history view
  // nobody asked for.
  useLayoutEffect(() => {
    if (!open) setHistoryOpen(false);
  }, [open]);

  function move(next: Position) {
    const panel = ref.current;
    if (!panel) return;
    position.current = place(panel, next);
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    const panel = ref.current;
    if (!panel || event.button !== 0 || !event.isPrimary) return;
    const bounds = panel.getBoundingClientRect();
    dragOffset.current = {
      x: event.clientX - bounds.left,
      y: event.clientY - bounds.top,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function applyDrag() {
    dragFrame.current = 0;
    const next = pendingPosition.current;
    pendingPosition.current = null;
    if (next) move(next);
  }

  function drag(event: PointerEvent<HTMLButtonElement>) {
    const offset = dragOffset.current;
    if (!offset || !event.currentTarget.hasPointerCapture(event.pointerId))
      return;
    pendingPosition.current = {
      x: event.clientX - offset.x,
      y: event.clientY - offset.y,
    };
    if (dragFrame.current) return;
    dragFrame.current = requestAnimationFrame(applyDrag);
  }

  function moveByKey(event: KeyboardEvent<HTMLButtonElement>) {
    const panel = ref.current;
    if (!panel || event.altKey || event.ctrlKey || event.metaKey) return;
    const delta = movement[event.key];
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    const bounds = panel.getBoundingClientRect();
    move({ x: bounds.left + delta.x, y: bounds.top + delta.y });
  }

  /** A released or lost pointer lands the panel on its last painted frame. */
  function dragPhaseEnd() {
    dragOffset.current = null;
    cancelAnimationFrame(dragFrame.current);
    dragFrame.current = 0;
    applyDrag();
  }

  // The panel answers keys wherever it is tapped, so a click on a figure or on
  // the blank part of the tape keeps typing on the keypad instead of dropping
  // focus to the page behind it.
  function keepFocus(event: ReactMouseEvent<HTMLElement>) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("button, a, input, select, textarea")) return;
    event.currentTarget.focus({ preventScroll: true });
  }

  return createPortal(
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- The handler only moves focus to this panel; every action inside keeps its own keyboard support.
    <section
      ref={ref}
      className="calculator-panel"
      style={noDragStyle}
      role="dialog"
      aria-labelledby={title}
      tabIndex={-1}
      inert={!open}
      data-calculator-scope="floating"
      onClick={keepFocus}
    >
      <header className="calculator-panel-header">
        <h2 className="calculator-panel-heading">
          <button
            type="button"
            className="calculator-panel-move"
            aria-describedby={moveHint}
            aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
            onPointerDown={startDrag}
            onPointerMove={drag}
            onPointerUp={dragPhaseEnd}
            onPointerCancel={dragPhaseEnd}
            onLostPointerCapture={dragPhaseEnd}
            onKeyDown={moveByKey}
          >
            <Grip aria-hidden />
            <span id={title}>Calculator</span>
          </button>
        </h2>
        <span id={moveHint} className="sr-only">
          Use arrow keys to move Calculator.
        </span>
        <CloseButton label="Close Calculator" onClick={onClose} />
      </header>
      <CalculatorSurface
        variant="panel"
        historyOpen={historyOpen}
        historyToggleRef={historyToggleRef}
        onToggleHistory={() => setHistoryOpen((previous) => !previous)}
      />
    </section>,
    document.body,
  );
}
