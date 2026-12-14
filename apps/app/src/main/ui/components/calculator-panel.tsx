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

/** The window box a drag may reach, in viewport pixels, measured once per open
 *  and per resize instead of on every frame of the drag. */
type PanelBounds = {
  leftMin: number;
  leftMax: number;
  topMin: number;
  topMax: number;
};

/** Where the panel last settled, kept across a close and a reopen. */
let savedPosition: Position | null = null;

/** A CSS length on the panel, in pixels, without letting a percentage through. */
function panelLength(
  style: CSSStyleDeclaration,
  name: string,
  fallback: number,
) {
  const value = Number.parseFloat(style.getPropertyValue(name));
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Reads the box a drag may reach: the app bar over the panel's top, the gap and
 * safe-area room the layout reserves on the side and the bottom, and the
 * panel's own measured size. One pass per open and per resize; the drag itself
 * only compares numbers, so moving the panel never flushes layout in a frame.
 */
function measureBounds(panel: HTMLElement): PanelBounds {
  const style = getComputedStyle(panel);
  const width = panel.offsetWidth;
  const height = panel.offsetHeight;
  const appBar = panelLength(style, "--app-bar-h", 60);
  const side = panelLength(style, "--calculator-panel-side", 16);
  const bottom = panelLength(style, "--calculator-panel-bottom", 16);
  const leftMax = Math.max(side, window.innerWidth - width - side);
  const topMax = Math.max(appBar, window.innerHeight - height - bottom);
  return { leftMin: side, leftMax, topMin: appBar, topMax };
}

/** Moves the panel and reports where it landed, clamped against the last
 *  measured box so the panel can never park against the window edge or under
 *  the header. */
function place(
  panel: HTMLElement,
  bounds: PanelBounds,
  position: Position,
): Position {
  const x = Math.min(Math.max(position.x, bounds.leftMin), bounds.leftMax);
  const y = Math.min(Math.max(position.y, bounds.topMin), bounds.topMax);
  panel.style.setProperty("--calculator-panel-left", `${x}px`);
  panel.style.setProperty("--calculator-panel-top", `${y}px`);
  return { x, y };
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
  /** The measured window box the drag clamps against, refreshed per open and resize. */
  const boundsRef = useRef<PanelBounds>({
    leftMin: 0,
    leftMax: 0,
    topMin: 0,
    topMax: 0,
  });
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
    boundsRef.current = measureBounds(panel);
    if (!position.current && savedPosition) {
      // A dragged panel comes back where it was left, clamped into the window
      // it is reopening in.
      position.current = place(panel, boundsRef.current, savedPosition);
    }
    const fit = () => {
      boundsRef.current = measureBounds(panel);
      if (position.current) place(panel, boundsRef.current, position.current);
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
    position.current = place(panel, boundsRef.current, next);
    savedPosition = position.current;
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    const panel = ref.current;
    if (!panel || event.button !== 0 || !event.isPrimary) return;
    const box = panel.getBoundingClientRect();
    // The window may have resized since the panel opened, and this is a press
    // rather than a frame of the drag, so the box is re-read once here.
    boundsRef.current = measureBounds(panel);
    dragOffset.current = {
      x: event.clientX - box.left,
      y: event.clientY - box.top,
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
    const box = panel.getBoundingClientRect();
    move({ x: box.left + delta.x, y: box.top + delta.y });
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
