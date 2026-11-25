import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

export type PointerPosition = { x: number; y: number };

type PointerDrag = {
  id: string;
  source: HTMLElement;
  origin: PointerPosition;
  position: PointerPosition;
};

type PointerDragOptions = {
  dropRoot?: RefObject<HTMLElement | null>;
  ignoreSelector?: string;
  getDropTarget?: (drag: PointerDrag) => string | null;
  onStart?: (drag: PointerDrag) => void;
  onFrame?: (drag: PointerDrag) => void;
  onFinish: (drag: PointerDrag, targetId: string | null) => void;
};

const MOUSE_DISTANCE = 5;
const HOLD_TIME = 300;
const HOLD_DISTANCE = 8;
const SCROLL_EDGE = 48;
const SCROLL_SPEED = 900;

function point(event: PointerEvent): PointerPosition {
  return { x: event.clientX, y: event.clientY };
}

function scrollParents(source: HTMLElement) {
  const parents: {
    element: HTMLElement;
    x: boolean;
    y: boolean;
    root: boolean;
    bounds: DOMRect | null;
  }[] = [];
  for (
    let element = source.parentElement;
    element;
    element = element.parentElement
  ) {
    const style = getComputedStyle(element);
    const root = element === document.scrollingElement;
    const x = root || /^(auto|scroll)$/.test(style.overflowX);
    const y = root || /^(auto|scroll)$/.test(style.overflowY);
    if (x || y) parents.push({ element, x, y, root, bounds: null });
  }
  return parents;
}

function edgeSpeed(value: number, start: number, end: number) {
  if (value < start || value > end) return 0;
  const edge = Math.min(SCROLL_EDGE, (end - start) / 2);
  if (edge <= 0) return 0;
  if (value < start + edge) return (value - start) / edge - 1;
  if (value > end - edge) return 1 - (end - value) / edge;
  return 0;
}

function autoScroll(
  parents: ReturnType<typeof scrollParents>,
  { x, y }: PointerPosition,
  elapsed: number,
) {
  let scrolledX = false;
  let scrolledY = false;
  const distance = (SCROLL_SPEED * elapsed) / 1000;
  for (const { element, x: horizontal, y: vertical, bounds } of parents) {
    const left = Math.max(0, bounds?.left ?? 0);
    const right = Math.min(
      bounds?.right ?? window.innerWidth,
      window.innerWidth,
    );
    const top = Math.max(0, bounds?.top ?? 0);
    const bottom = Math.min(
      bounds?.bottom ?? window.innerHeight,
      window.innerHeight,
    );
    if (x < left || x > right || y < top || y > bottom) continue;

    const dx = horizontal && !scrolledX ? edgeSpeed(x, left, right) : 0;
    const dy = vertical && !scrolledY ? edgeSpeed(y, top, bottom) : 0;
    if (!dx && !dy) continue;
    const beforeX = element.scrollLeft;
    const beforeY = element.scrollTop;
    // Keep the smallest edge step large enough for integer scroll offsets.
    element.scrollBy({
      left: dx && Math.sign(dx) * Math.max(1, Math.abs(dx * distance)),
      top: dy && Math.sign(dy) * Math.max(1, Math.abs(dy * distance)),
      behavior: "instant",
    });
    scrolledX ||= element.scrollLeft !== beforeX;
    scrolledY ||= element.scrollTop !== beforeY;
    if (scrolledX && scrolledY) break;
  }
  return scrolledX || scrolledY;
}

export function usePointerDrag(options: PointerDragOptions) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [hoveredDropTarget, setHoveredDropTarget] = useState<string | null>(
    null,
  );
  // Position changes every frame. Consumers can paint it without rerendering lists.
  const position = useRef<PointerPosition | null>(null);
  const latest = useRef(options);
  const cleanup = useRef<(() => void) | null>(null);
  latest.current = options;

  useLayoutEffect(() => () => cleanup.current?.(), []);

  const getPointerHandlers = useCallback((id: string) => {
    return {
      onPointerDown(event: ReactPointerEvent<HTMLElement>) {
        const source = event.currentTarget;
        const { ignoreSelector } = latest.current;
        if (
          cleanup.current ||
          !event.isPrimary ||
          event.button !== 0 ||
          !(event.target instanceof Element) ||
          !source.contains(event.target) ||
          (ignoreSelector &&
            source.contains(event.target.closest(ignoreSelector)))
        ) {
          return;
        }

        const { pointerId } = event;
        const hold = event.pointerType !== "mouse";
        const origin = point(event.nativeEvent);
        const drag = { id, source, origin, position: origin };
        const listeners = new AbortController();
        const { signal } = listeners;
        let active = false;
        let cancelled = false;
        let timer = 0;
        let frame = 0;
        let frameTime = 0;
        let hovered: string | null = null;
        let parents: ReturnType<typeof scrollParents> = [];
        let observer: ResizeObserver | null = null;
        let geometryDirty = true;
        let scrollDirty = true;

        function invalidateGeometry() {
          geometryDirty = true;
          scrollDirty = true;
        }

        function targetAt() {
          if (latest.current.getDropTarget)
            return latest.current.getDropTarget(drag);
          const { x, y } = drag.position;
          const target = document
            .elementFromPoint(x, y)
            ?.closest<HTMLElement>("[data-drop-target]");
          const root = latest.current.dropRoot;
          return target && (!root || root.current?.contains(target))
            ? (target.dataset.dropTarget ?? null)
            : null;
        }

        function stop() {
          cleanup.current = null;
          listeners.abort();
          window.clearTimeout(timer);
          window.cancelAnimationFrame(frame);
          observer?.disconnect();
          if (source.hasPointerCapture(pointerId))
            source.releasePointerCapture(pointerId);
          position.current = null;
        }

        function finish(targetId: string | null, waitForRelease = false) {
          if (waitForRelease) {
            cancelled = true;
            window.cancelAnimationFrame(frame);
            observer?.disconnect();
            position.current = null;
          } else {
            stop();
          }
          if (!active) return;
          active = false;
          setDraggingId(null);
          setHoveredDropTarget(null);
          latest.current.onFinish(drag, targetId);
        }

        function update(now: number) {
          if (!source.isConnected) {
            finish(null);
            return;
          }
          const elapsed = Math.min(32, now - frameTime);
          frameTime = now;
          const moved = position.current !== drag.position;
          if (moved || scrollDirty) {
            if (geometryDirty) {
              for (const parent of parents) {
                if (!parent.root)
                  parent.bounds = parent.element.getBoundingClientRect();
              }
              geometryDirty = false;
            }
            position.current = drag.position;
            const customTarget = latest.current.getDropTarget;
            // Board hit testing can read layout. Do it before the scroll write,
            // then pick up any scrolled content on the next animation frame.
            let targetId = customTarget ? null : targetAt();
            scrollDirty = autoScroll(parents, drag.position, elapsed);
            if (customTarget) targetId = customTarget(drag);
            if (hovered !== targetId) {
              hovered = targetId;
              setHoveredDropTarget(targetId);
            }
            if (moved || customTarget) latest.current.onFrame?.(drag);
          }
          frame = window.requestAnimationFrame(update);
        }

        function start() {
          if (!source.isConnected) {
            stop();
            return;
          }
          try {
            source.setPointerCapture(pointerId);
          } catch {
            stop();
            return;
          }
          active = true;
          parents = scrollParents(source);
          observer = new ResizeObserver(invalidateGeometry);
          for (const { element } of parents) observer.observe(element);
          const dropRoot = latest.current.dropRoot?.current;
          if (dropRoot) observer.observe(dropRoot);
          window.addEventListener("resize", invalidateGeometry, { signal });
          window.addEventListener(
            "scroll",
            (event) => {
              scrollDirty = true;
              // The innermost scroller can move its content without moving
              // any measured scroll container. Outer scrolls move both.
              if (event.target !== parents[0]?.element) geometryDirty = true;
            },
            { capture: true, passive: true, signal },
          );
          position.current = drag.position;
          setDraggingId(id);
          latest.current.onStart?.(drag);
          frameTime = performance.now();
          frame = window.requestAnimationFrame(update);
        }

        cleanup.current = stop;
        if (hold) {
          timer = window.setTimeout(start, HOLD_TIME);
          // Touch action is decided at pointerdown. A cancellable touchmove
          // keeps native scrolling available until the long press activates.
          window.addEventListener(
            "touchmove",
            (move) => {
              if (active && move.cancelable && move.touches.length === 1)
                move.preventDefault();
            },
            { passive: false, signal },
          );
          source.addEventListener(
            "contextmenu",
            (menu) => menu.preventDefault(),
            { signal },
          );
        }
        window.addEventListener(
          "pointermove",
          (move) => {
            if (move.pointerId !== pointerId) return;
            if (move.buttons === 0) {
              finish(null);
              return;
            }
            if (
              move.clientX !== drag.position.x ||
              move.clientY !== drag.position.y
            )
              drag.position = point(move);
            if (active || cancelled) return;
            const distance = Math.hypot(
              drag.position.x - origin.x,
              drag.position.y - origin.y,
            );
            if (hold && distance > HOLD_DISTANCE) stop();
            if (!hold && distance >= MOUSE_DISTANCE) start();
          },
          { signal },
        );
        window.addEventListener(
          "pointerup",
          (up) => {
            if (up.pointerId !== pointerId) return;
            drag.position = point(up);
            if (active || cancelled) {
              // A drag release must not activate card or ancestor click handlers.
              const suppressClick = (click: MouseEvent) => {
                click.preventDefault();
                click.stopImmediatePropagation();
              };
              window.addEventListener("click", suppressClick, {
                capture: true,
                once: true,
              });
              window.setTimeout(
                () => window.removeEventListener("click", suppressClick, true),
                0,
              );
            }
            finish(active ? targetAt() : null);
          },
          { signal },
        );
        window.addEventListener(
          "pointercancel",
          (cancel) => {
            if (cancel.pointerId === pointerId) finish(null);
          },
          { signal },
        );
        source.addEventListener(
          "lostpointercapture",
          (lost) => {
            if (
              lost instanceof PointerEvent &&
              lost.pointerId === pointerId &&
              lost.target === source &&
              (active || cancelled)
            )
              finish(null);
          },
          { signal },
        );
        window.addEventListener("blur", () => finish(null), { signal });
        window.addEventListener(
          "keydown",
          (key) => {
            if (key.key !== "Escape") return;
            if (active) {
              key.preventDefault();
              key.stopPropagation();
              // Keep capture until release so Escape cannot turn a drag into a click.
              finish(null, true);
            } else if (!cancelled) {
              stop();
            }
          },
          { capture: true, signal },
        );
      },
    };
  }, []);

  return { getPointerHandlers, draggingId, position, hoveredDropTarget };
}
