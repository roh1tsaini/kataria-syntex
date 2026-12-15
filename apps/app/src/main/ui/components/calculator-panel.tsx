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
import { CalculatorSurface } from "./calculator-surface";
import { CloseButton } from "./icon-button";
import { noDragStyle } from "./title-bar";
import "./calculator-panel.css";

type Position = { x: number; y: number };
type Size = { width: number; height: number };
type ResizeEdge = "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";

const resizeEdges: ResizeEdge[] = ["n", "s", "e", "w", "nw", "ne", "sw", "se"];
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

/** The size range one window allows a resized panel. */
type SizeLimits = {
  minW: number;
  minH: number;
  maxW: number;
  maxH: number;
  side: number;
  bottom: number;
  appBar: number;
};

/** A resize gesture: the edge it holds and the box it started from. */
type ResizeStart = {
  edge: ResizeEdge;
  pointerX: number;
  pointerY: number;
  left: number;
  top: number;
  width: number;
  height: number;
};

/** One coalesced resize frame. */
type ResizeBox = { left: number; top: number; width: number; height: number };

/** Where the panel last settled, kept across a close and a reopen. */
let savedPosition: Position | null = null;

/** The size the panel last settled at, kept across a close and a reopen. */
let savedSize: Size | null = null;

/** One pointer query for the session: a resize frame must not build a new list
 *  on every pointer move. */
let coarsePointer: MediaQueryList | null = null;

function isCoarsePointer() {
  coarsePointer ??= window.matchMedia("(pointer: coarse)");
  return coarsePointer.matches;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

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

/**
 * Reads the size range a resize may reach. The panel keeps its side gap and
 * clears the app bar and the bottom safe area, a touch screen keeps a taller
 * floor, and the caps stop it from swallowing the whole workspace.
 */
function measureSizeLimits(panel: HTMLElement): SizeLimits {
  const style = getComputedStyle(panel);
  const side = panelLength(style, "--calculator-panel-side", 16);
  const bottom = panelLength(style, "--calculator-panel-bottom", 16);
  const appBar = panelLength(style, "--app-bar-h", 60);
  const maxAvailW = Math.max(240, window.innerWidth - side * 2);
  const maxAvailH = Math.max(320, window.innerHeight - appBar - bottom);
  return {
    minW: Math.min(300, maxAvailW),
    minH: Math.min(isCoarsePointer() ? 452 : 440, maxAvailH),
    maxW: Math.min(640, maxAvailW),
    maxH: Math.min(760, maxAvailH),
    side,
    bottom,
    appBar,
  };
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
 * dragged by its whole header, nudged with the arrow keys, and resized from any
 * corner or edge, inside the safe area.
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
  const resizeStart = useRef<ResizeStart | null>(null);
  const resizeFrame = useRef(0);
  const pendingResize = useRef<ResizeBox | null>(null);
  const [dragging, setDragging] = useState(false);
  const [resizing, setResizing] = useState(false);
  const historyToggleRef = useRef<HTMLButtonElement>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  // Read inside the Escape listener without re-attaching it on every toggle.
  const historyOpenRef = useRef(false);
  historyOpenRef.current = historyOpen;
  const close = useEffectEvent(onClose);

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!open || !panel) return;
    if (!position.current && savedPosition) {
      // A dragged panel comes back where it was left, clamped into the window
      // it is reopening in.
      position.current = savedPosition;
    }
    const fit = () => {
      const limits = measureSizeLimits(panel);
      if (savedSize) {
        // A resized panel reopens at its remembered size, clamped into the
        // window it is reopening in, before the box is measured for the drag.
        panel.style.setProperty(
          "--calculator-panel-width",
          `${clamp(savedSize.width, limits.minW, limits.maxW)}px`,
        );
        panel.style.setProperty(
          "--calculator-panel-height",
          `${clamp(savedSize.height, limits.minH, limits.maxH)}px`,
        );
      }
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
      resizeStart.current = null;
      cancelAnimationFrame(resizeFrame.current);
      resizeFrame.current = 0;
      pendingResize.current = null;
      setDragging(false);
      setResizing(false);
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

  function startDrag(event: PointerEvent<HTMLElement>) {
    const panel = ref.current;
    if (!panel || event.button !== 0 || !event.isPrimary) return;
    // A press on the close circle or on any other control keeps its own job.
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest(
        "button:not(.calculator-panel-move), a, input, select, textarea",
      )
    )
      return;
    // Also keeps a mouse press from selecting the title or leaving a ring on it.
    event.preventDefault();
    panel.focus({ preventScroll: true });
    const box = panel.getBoundingClientRect();
    // The window may have resized since the panel opened, and this is a press
    // rather than a frame of the drag, so the box is re-read once here.
    boundsRef.current = measureBounds(panel);
    dragOffset.current = {
      x: event.clientX - box.left,
      y: event.clientY - box.top,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  }

  function applyDrag() {
    dragFrame.current = 0;
    const next = pendingPosition.current;
    pendingPosition.current = null;
    if (next) move(next);
  }

  function drag(event: PointerEvent<HTMLElement>) {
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

  /** A released or lost pointer lands the panel on its last painted frame. */
  function dragPhaseEnd() {
    dragOffset.current = null;
    cancelAnimationFrame(dragFrame.current);
    dragFrame.current = 0;
    applyDrag();
    setDragging(false);
  }

  function startResize(edge: ResizeEdge, event: PointerEvent<HTMLDivElement>) {
    const panel = ref.current;
    if (!panel || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    event.stopPropagation();
    panel.focus({ preventScroll: true });
    // The live box, so a resize starts from where the panel really is even
    // before it was ever dragged.
    const box = panel.getBoundingClientRect();
    resizeStart.current = {
      edge,
      pointerX: event.clientX,
      pointerY: event.clientY,
      left: box.left,
      top: box.top,
      width: box.width,
      height: box.height,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setResizing(true);
  }

  function applyResize() {
    resizeFrame.current = 0;
    const next = pendingResize.current;
    pendingResize.current = null;
    const panel = ref.current;
    if (!next || !panel) return;
    panel.style.setProperty("--calculator-panel-width", `${next.width}px`);
    panel.style.setProperty("--calculator-panel-height", `${next.height}px`);
    panel.style.setProperty("--calculator-panel-left", `${next.left}px`);
    panel.style.setProperty("--calculator-panel-top", `${next.top}px`);
    position.current = { x: next.left, y: next.top };
    savedPosition = position.current;
    savedSize = { width: next.width, height: next.height };
  }

  function resize(event: PointerEvent<HTMLDivElement>) {
    const start = resizeStart.current;
    const panel = ref.current;
    if (
      !start ||
      !panel ||
      !event.currentTarget.hasPointerCapture(event.pointerId)
    )
      return;
    const limits = measureSizeLimits(panel);
    const dx = event.clientX - start.pointerX;
    const dy = event.clientY - start.pointerY;
    let { left, top, width, height } = start;
    if (start.edge.includes("e")) {
      const maxEdgeW = Math.min(
        limits.maxW,
        window.innerWidth - limits.side - start.left,
      );
      width = clamp(start.width + dx, limits.minW, maxEdgeW);
      left = start.left;
    }
    if (start.edge.includes("w")) {
      const anchorRight = start.left + start.width;
      const maxEdgeW = Math.min(limits.maxW, anchorRight - limits.side);
      width = clamp(start.width - dx, limits.minW, maxEdgeW);
      left = anchorRight - width;
    }
    if (start.edge.includes("s")) {
      const maxEdgeH = Math.min(
        limits.maxH,
        window.innerHeight - limits.bottom - start.top,
      );
      height = clamp(start.height + dy, limits.minH, maxEdgeH);
      top = start.top;
    }
    if (start.edge.includes("n")) {
      const anchorBottom = start.top + start.height;
      const maxEdgeH = Math.min(limits.maxH, anchorBottom - limits.appBar);
      height = clamp(start.height - dy, limits.minH, maxEdgeH);
      top = anchorBottom - height;
    }
    pendingResize.current = { left, top, width, height };
    if (resizeFrame.current) return;
    resizeFrame.current = requestAnimationFrame(applyResize);
  }

  /** A released or lost pointer lands the resize on its last painted frame. */
  function resizePhaseEnd() {
    resizeStart.current = null;
    cancelAnimationFrame(resizeFrame.current);
    resizeFrame.current = 0;
    applyResize();
    setResizing(false);
    const panel = ref.current;
    if (panel) boundsRef.current = measureBounds(panel);
  }

  /** Resizes from the top-left corner by keyboard, clamped like a drag. */
  function resizeByKey(panel: HTMLElement, box: DOMRect, delta: Position) {
    const limits = measureSizeLimits(panel);
    const maxEdgeW = Math.min(
      limits.maxW,
      window.innerWidth - limits.side - box.left,
    );
    const maxEdgeH = Math.min(
      limits.maxH,
      window.innerHeight - limits.bottom - box.top,
    );
    const width = clamp(box.width + delta.x, limits.minW, maxEdgeW);
    const height = clamp(box.height + delta.y, limits.minH, maxEdgeH);
    panel.style.setProperty("--calculator-panel-width", `${width}px`);
    panel.style.setProperty("--calculator-panel-height", `${height}px`);
    panel.style.setProperty("--calculator-panel-left", `${box.left}px`);
    panel.style.setProperty("--calculator-panel-top", `${box.top}px`);
    position.current = { x: box.left, y: box.top };
    savedPosition = position.current;
    savedSize = { width, height };
    boundsRef.current = measureBounds(panel);
  }

  function moveOrResizeByKey(event: KeyboardEvent<HTMLButtonElement>) {
    const panel = ref.current;
    if (!panel || event.altKey || event.ctrlKey || event.metaKey) return;
    const delta = movement[event.key];
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    const box = panel.getBoundingClientRect();
    if (event.shiftKey) {
      resizeByKey(panel, box, delta);
      return;
    }
    move({ x: box.left + delta.x, y: box.top + delta.y });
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
      data-dragging={dragging || undefined}
      data-resizing={resizing || undefined}
      onClick={keepFocus}
    >
      <header
        className="calculator-panel-header"
        data-dragging={dragging || undefined}
        onPointerDown={startDrag}
        onPointerMove={drag}
        onPointerUp={dragPhaseEnd}
        onPointerCancel={dragPhaseEnd}
        onLostPointerCapture={dragPhaseEnd}
      >
        <span className="calculator-panel-header-spacer" aria-hidden="true" />
        <h2 className="calculator-panel-heading">
          <button
            type="button"
            className="calculator-panel-move"
            aria-describedby={moveHint}
            aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown"
            onKeyDown={moveOrResizeByKey}
          >
            <span id={title}>Calculator</span>
          </button>
        </h2>
        <span id={moveHint} className="sr-only">
          Use arrow keys to move Calculator, and Shift with an arrow key to
          resize it.
        </span>
        <CloseButton label="Close Calculator" onClick={onClose} />
      </header>
      <CalculatorSurface
        variant="panel"
        historyOpen={historyOpen}
        historyToggleRef={historyToggleRef}
        onToggleHistory={() => setHistoryOpen((previous) => !previous)}
      />
      {resizeEdges.map((edge) => (
        <div
          key={edge}
          className="calculator-panel-resize"
          data-calculator-resize={edge}
          aria-hidden="true"
          onPointerDown={(event) => startResize(edge, event)}
          onPointerMove={resize}
          onPointerUp={resizePhaseEnd}
          onPointerCancel={resizePhaseEnd}
          onLostPointerCapture={resizePhaseEnd}
        />
      ))}
    </section>,
    document.body,
  );
}
