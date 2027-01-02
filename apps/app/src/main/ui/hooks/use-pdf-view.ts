import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import type { PrintPaper } from "@kataria-syntex/shared/print-paper";
import type { PdfRegion } from "@/lib/pdf/pdf-file";
import {
  clampZoom,
  fitPageZoom,
  fitWidthZoom,
  gestureTransform,
  layoutPages,
  lowestZoom,
  pointAt,
  readingZoom,
  scrollTo,
  stepZoom,
  visibleRange,
  wheelFactor,
  zoomPercent,
  type PdfLayout,
  type PdfPoint,
  type PdfRange,
  type PdfScroll,
  type PdfSize,
  type PdfView,
} from "@/lib/pdf/pdf-layout";
import { createLayoutFrame } from "@/ui/lib/layout-frame";
import { getMotionTiming } from "@/ui/lib/motion";
import { readPdfZoom, savePdfZoom, type Zoom } from "@/ui/lib/pdf-zoom";

type Measured = PdfView & { density: number };
type Place = { x: number; y: number };
/** What a running gesture shows before it becomes the real layout. */
type Preview = { zoom: number; layout: PdfLayout; scroll: PdfScroll };

const PHONE_ROOM = { side: 8, top: 12, gap: 12 };
/** `side` is `--paper-inset`, which the heading over the paper shares. */
const WIDE_ROOM = { side: 16, top: 16, gap: 16 };
/** A wheel has no end of its own, so a short rest is one. */
const WHEEL_REST_MS = 140;
const DOUBLE_TAP_MS = 300;
const TAP_SLOP = 24;

const sameRange = (a: PdfRange, b: PdfRange) =>
  a.first === b.first && a.last === b.last && a.current === b.current;

/**
 * Zoom and position of the paper. Scrolling is the browser's own. A zoom moves
 * the finished pictures with transforms only, and becomes the real layout once,
 * when the gesture ends.
 */
export function usePdfView({
  paper,
  pages,
  focus,
  phone,
  rootRef,
  scrollerRef,
  controlsRef,
  percentRef,
}: {
  /** What the zoom is remembered for. */
  paper: PrintPaper;
  pages: readonly PdfSize[];
  focus?: PdfRegion;
  phone: boolean;
  /** The whole viewer, for its zoom keys. */
  rootRef: RefObject<HTMLDivElement | null>;
  scrollerRef: RefObject<HTMLDivElement | null>;
  /** The floating controls, whose height stays free under the last page. */
  controlsRef: RefObject<HTMLElement | null>;
  percentRef: RefObject<HTMLElement | null>;
}) {
  const [view, setView] = useState<Measured | null>(null);
  const [wanted, setWanted] = useState(() => readPdfZoom(paper));
  const [range, setRange] = useState<PdfRange>({
    first: 0,
    last: 0,
    current: 0,
  });

  const zoom = view ? zoomOf(wanted, pages, view, focus) : 1;
  const layout = useMemo(
    () => (view ? layoutPages(pages, zoom, view, view.density) : null),
    [pages, zoom, view],
  );

  /** The layout on screen, for handlers that run between renders. */
  const live = useRef<{
    pages: readonly PdfSize[];
    view: Measured;
    zoom: number;
    layout: PdfLayout;
  } | null>(null);
  const sheets = useRef(new Map<number, HTMLElement>());
  const preview = useRef<Preview | null>(null);
  /** The scroll the next layout starts at. */
  const landing = useRef<PdfScroll | null>(null);
  /** The paper in the middle of the view, kept there through a resize. Null
   *  until someone moves it: an untouched PDF opens at its start again. */
  const held = useRef<PdfPoint | null>(null);
  /** Where the code last scrolled to, so its own scroll is not a move. */
  const placed = useRef<PdfScroll>({ left: 0, top: 0 });
  const glide = useRef(0);
  /** A double tap only looks closer for a moment, so it is not remembered. */
  const looking = useRef(false);

  const showRange = useCallback((next: PdfRange) => {
    setRange((current) => (sameRange(current, next) ? current : next));
  }, []);

  const applyPreview = useCallback(() => {
    const shown = preview.current;
    const now = live.current;
    const scroller = scrollerRef.current;
    if (!shown || !now || !scroller) return;
    const from = { left: scroller.scrollLeft, top: scroller.scrollTop };
    for (const [index, sheet] of sheets.current) {
      const box = now.layout.boxes[index];
      const next = shown.layout.boxes[index];
      if (box && next)
        sheet.style.transform = gestureTransform(box, from, next, shown.scroll);
    }
  }, [scrollerRef]);

  const writePercent = useCallback(
    (value: number) => {
      const label = percentRef.current;
      const text = zoomPercent(value);
      if (label && label.textContent !== text) label.textContent = text;
    },
    [percentRef],
  );

  /** Shows `next` at once, with `point` of the paper kept at `at`. */
  const show = useCallback(
    (next: number, point: PdfPoint, at: Place) => {
      const now = live.current;
      if (!now) return;
      const target = clampZoom(next, now.pages, now.view);
      const nextLayout = layoutPages(now.pages, target, now.view);
      const scroll = scrollTo(nextLayout, now.view, point, at);
      preview.current = { zoom: target, layout: nextLayout, scroll };
      applyPreview();
      writePercent(target);
      showRange(visibleRange(nextLayout, now.view, scroll));
    },
    [applyPreview, showRange, writePercent],
  );

  /** Turns what the gesture shows into the real layout, in one frame. */
  const settle = useCallback(() => {
    cancelAnimationFrame(glide.current);
    glide.current = 0;
    const shown = preview.current;
    const passing = looking.current;
    looking.current = false;
    if (!shown) return;
    preview.current = null;
    landing.current = shown.scroll;
    let next: Zoom = { fit: "free", zoom: shown.zoom };
    if (!passing) savePdfZoom(paper, next);
    else if (live.current) {
      // Back from a closer look it fits its room again, also after a resize.
      const now = live.current;
      const opening = readPdfZoom(paper);
      if (
        Math.abs(zoomOf(opening, now.pages, now.view, focus) - shown.zoom) <
        1e-4
      )
        next = opening;
    }
    flushSync(() => setWanted(next));
  }, [focus, paper]);

  const middle = (now: { view: Measured }): Place => ({
    x: now.view.width / 2,
    y: (now.view.height - now.view.room.bottom) / 2,
  });

  const paperAt = useCallback(
    (at: Place): PdfPoint | null => {
      const now = live.current;
      const scroller = scrollerRef.current;
      if (!now || !scroller) return null;
      return pointAt(
        now.layout,
        scroller.scrollLeft + at.x,
        scroller.scrollTop + at.y,
      );
    },
    [scrollerRef],
  );

  const step = useCallback(
    (direction: 1 | -1) => {
      settle();
      const now = live.current;
      if (!now) return;
      const next = stepZoom(
        now.zoom,
        direction,
        lowestZoom(now.pages, now.view),
      );
      const at = middle(now);
      const point = paperAt(at);
      if (next === null || !point) return;
      show(next, point, at);
      settle();
    },
    [paperAt, settle, show],
  );

  const fit = useCallback(
    (to: "width" | "page") => {
      settle();
      const now = live.current;
      const point = now && paperAt(middle(now));
      if (!now || !point) return;
      const target =
        to === "width"
          ? fitWidthZoom(now.pages, now.view, focus)
          : fitPageZoom(now.pages, now.view);
      // A long document stays on the page being read.
      landing.current = scrollTo(
        layoutPages(now.pages, target, now.view, now.view.density),
        now.view,
        openingPoint(point.page, to === "width" ? focus : undefined),
        { x: now.view.room.side, y: now.view.room.top },
      );
      savePdfZoom(paper, { fit: to });
      setWanted({ fit: to });
    },
    [focus, paper, paperAt, settle],
  );

  const glideTo = useCallback(
    (target: number, point: PdfPoint, at: Place) => {
      const now = live.current;
      if (!now) return;
      const { duration } = getMotionTiming("navigation");
      const from = now.zoom;
      const started = performance.now();
      const frame = (time: number) => {
        const share = duration
          ? Math.min(1, Math.max(0, time - started) / duration)
          : 1;
        const eased = 1 - (1 - share) ** 3;
        show(from * (target / from) ** eased, point, at);
        if (share < 1) glide.current = requestAnimationFrame(frame);
        else settle();
      };
      frame(duration ? started : started + 1);
    },
    [settle, show],
  );

  // The paper area and its controls are measured before the first paint, so the
  // blank sheet already stands where the real one will.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const controls = controlsRef.current;
    if (!scroller || !controls) return;
    const measure = () => {
      const width = scroller.clientWidth;
      const height = scroller.clientHeight;
      // Hidden, such as behind a Details view: keep the last size.
      if (!width || !height) return;
      // The room kept for a scrollbar is part of the space beside the sheet.
      const bar = (scroller.offsetWidth - width) / 2;
      const room = phone
        ? PHONE_ROOM
        : { ...WIDE_ROOM, side: Math.max(0, WIDE_ROOM.side - bar) };
      const bottom = controls.offsetHeight + 2 * room.gap;
      const density = window.devicePixelRatio || 1;
      setView((current) =>
        current &&
        current.width === width &&
        current.height === height &&
        current.density === density &&
        current.room.side === room.side &&
        current.room.bottom === bottom
          ? current
          : { width, height, density, room: { ...room, bottom } },
      );
    };
    measure();
    const frame = createLayoutFrame(measure);
    const observer = new ResizeObserver(frame.schedule);
    observer.observe(scroller);
    observer.observe(controls);
    window.addEventListener("resize", frame.schedule);
    return () => {
      observer.disconnect();
      frame.cancel();
      window.removeEventListener("resize", frame.schedule);
    };
  }, [scrollerRef, controlsRef, phone]);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !view || !layout) return;
    live.current = { pages, view, zoom, layout };
    if (preview.current) {
      applyPreview();
      return;
    }
    for (const sheet of sheets.current.values()) sheet.style.transform = "";
    writePercent(zoom);
    const opening = scrollTo(layout, view, openingPoint(0, focus), {
      x: view.room.side,
      y: view.room.top,
    });
    const center = { x: view.width / 2, y: view.height / 2 };
    const scroll =
      landing.current ??
      (held.current ? scrollTo(layout, view, held.current, center) : opening);
    // Fitted again at its start, it opens there after a resize too.
    const atStart =
      wanted.fit !== "free" && scroll.top <= opening.top && !phone;
    if (landing.current)
      held.current = atStart
        ? null
        : pointAt(layout, scroll.left + center.x, scroll.top + center.y);
    landing.current = null;
    scroller.scrollTo({ ...scroll, behavior: "instant" });
    const larger = layout.width > view.width || layout.height > view.height;
    if (!larger) scroller.removeAttribute("data-drag");
    else if (!scroller.hasAttribute("data-drag"))
      scroller.setAttribute("data-drag", "");
    placed.current = { left: scroller.scrollLeft, top: scroller.scrollTop };
    showRange(visibleRange(layout, view, scroll));
  }, [
    pages,
    view,
    zoom,
    layout,
    wanted,
    focus,
    phone,
    applyPreview,
    scrollerRef,
    showRange,
    writePercent,
  ]);

  // A page that joins during a gesture takes its place in it.
  useLayoutEffect(() => {
    applyPreview();
  }, [range, applyPreview]);

  const reset = useCallback(() => {
    cancelAnimationFrame(glide.current);
    preview.current = null;
    landing.current = null;
    held.current = null;
    looking.current = false;
    setWanted(readPdfZoom(paper));
  }, [paper]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const placeOf = (point: { clientX: number; clientY: number }): Place => {
      const box = scroller.getBoundingClientRect();
      return {
        x: point.clientX - box.left - scroller.clientLeft,
        y: point.clientY - box.top - scroller.clientTop,
      };
    };

    const followScroll = createLayoutFrame(() => {
      const now = live.current;
      if (!now || preview.current) return;
      const scroll = { left: scroller.scrollLeft, top: scroller.scrollTop };
      if (
        Math.abs(scroll.left - placed.current.left) > 1 ||
        Math.abs(scroll.top - placed.current.top) > 1
      )
        held.current = pointAt(
          now.layout,
          scroll.left + now.view.width / 2,
          scroll.top + now.view.height / 2,
        );
      showRange(visibleRange(now.layout, now.view, scroll));
    });

    /** Closer around `at`, or back to the opening view from up close. */
    const toggleClose = (at: Place) => {
      const now = live.current;
      const point = paperAt(at);
      if (!now || !point) return;
      const opening = zoomOf(readPdfZoom(paper), now.pages, now.view, focus);
      const close = clampZoom(readingZoom(opening), now.pages, now.view);
      looking.current = true;
      glideTo(now.zoom < (opening + close) / 2 ? close : opening, point, at);
    };

    let rest = 0;
    let wheel: { point: PdfPoint; at: Place } | null = null;
    const endWheel = () => {
      window.clearTimeout(rest);
      if (!wheel) return;
      wheel = null;
      settle();
    };
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) {
        endWheel();
        return;
      }
      event.preventDefault();
      endDrag();
      const at = placeOf(event);
      // A pointer that moved zooms around its new place.
      if (
        !wheel ||
        Math.hypot(wheel.at.x - at.x, wheel.at.y - at.y) > TAP_SLOP
      ) {
        endWheel();
        settle();
        const point = paperAt(at);
        if (!point) return;
        wheel = { point, at };
      }
      const now = preview.current?.zoom ?? live.current?.zoom;
      if (now === undefined) return;
      show(
        now * wheelFactor(event.deltaY, event.deltaMode),
        wheel.point,
        wheel.at,
      );
      window.clearTimeout(rest);
      rest = window.setTimeout(endWheel, WHEEL_REST_MS);
    };

    let pinch: { point: PdfPoint; spread: number; zoom: number } | null = null;
    let tap: { at: Place; time: number } | null = null;
    let lastTouch = 0;
    let lastTap: { at: Place; time: number } | null = null;
    const fingers = (touches: TouchList) => {
      const [first, second] = [touches[0], touches[1]];
      if (!first || !second) return null;
      const a = placeOf(first);
      const b = placeOf(second);
      return {
        at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        spread: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      };
    };
    const onTouchStart = (event: TouchEvent) => {
      // The paper owns its touches: none of them opens the side menu.
      event.stopPropagation();
      endWheel();
      if (glide.current) settle();
      const two = fingers(event.touches);
      if (two) {
        event.preventDefault();
        tap = lastTap = null;
        settle();
        const point = paperAt(two.at);
        const now = live.current;
        pinch = point && now && { point, spread: two.spread, zoom: now.zoom };
        return;
      }
      const touch = event.touches[0];
      tap = touch ? { at: placeOf(touch), time: event.timeStamp } : null;
    };
    const onTouchMove = (event: TouchEvent) => {
      event.stopPropagation();
      const two = pinch && fingers(event.touches);
      if (pinch && two) {
        if (event.cancelable) event.preventDefault();
        show((pinch.zoom * two.spread) / pinch.spread, pinch.point, two.at);
        return;
      }
      const touch = event.touches[0];
      if (!tap || !touch) return;
      const at = placeOf(touch);
      if (Math.hypot(at.x - tap.at.x, at.y - tap.at.y) > TAP_SLOP / 2)
        tap = null;
    };
    const onTouchEnd = (event: TouchEvent) => {
      event.stopPropagation();
      lastTouch = event.timeStamp;
      if (pinch) {
        if (event.touches.length < 2) {
          pinch = null;
          settle();
        }
        return;
      }
      const ended = tap;
      tap = null;
      if (
        !ended ||
        event.type !== "touchend" ||
        event.timeStamp - ended.time > DOUBLE_TAP_MS
      )
        return;
      const before = lastTap;
      lastTap = { at: ended.at, time: event.timeStamp };
      if (
        !before ||
        event.timeStamp - before.time > DOUBLE_TAP_MS ||
        Math.hypot(before.at.x - ended.at.x, before.at.y - ended.at.y) >
          TAP_SLOP
      )
        return;
      lastTap = null;
      toggleClose(ended.at);
    };

    // A mouse moves the paper by hand and looks closer with a double click. A
    // finger scrolls and taps, so only the mouse comes here.
    let drag: { from: Place; scroll: PdfScroll; pointer: number } | null = null;
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      const at = placeOf(event);
      const onBar =
        at.x >= scroller.clientWidth || at.y >= scroller.clientHeight;
      const onWords =
        event.target instanceof Element &&
        event.target.closest(".pdf-text span") !== null;
      if (onBar || onWords || !scroller.hasAttribute("data-drag")) return;
      endWheel();
      settle();
      drag = {
        from: at,
        scroll: { left: scroller.scrollLeft, top: scroller.scrollTop },
        pointer: event.pointerId,
      };
      scroller.setPointerCapture(event.pointerId);
      // A drag selects nothing, so it lets go of words chosen before it.
      window.getSelection()?.removeAllRanges();
      scroller.setAttribute("data-drag", "on");
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      const at = placeOf(event);
      scroller.scrollTo({
        left: drag.scroll.left + drag.from.x - at.x,
        top: drag.scroll.top + drag.from.y - at.y,
        behavior: "instant",
      });
    };
    const endDrag = () => {
      if (!drag) return;
      drag = null;
      if (scroller.hasAttribute("data-drag"))
        scroller.setAttribute("data-drag", "");
    };
    const onMouseDown = (event: MouseEvent) => {
      // The second click of two zooms, so it selects no word.
      if (event.detail > 1) event.preventDefault();
    };
    const onDoubleClick = (event: MouseEvent) => {
      // Two taps end in one too, and have zoomed already.
      if (lastTouch && event.timeStamp - lastTouch < 2 * DOUBLE_TAP_MS) return;
      if (glide.current) settle();
      toggleClose(placeOf(event));
    };

    scroller.addEventListener("scroll", followScroll.schedule, {
      passive: true,
    });
    scroller.addEventListener("wheel", onWheel, { passive: false });
    scroller.addEventListener("touchstart", onTouchStart, { passive: false });
    scroller.addEventListener("touchmove", onTouchMove, { passive: false });
    scroller.addEventListener("touchend", onTouchEnd);
    scroller.addEventListener("touchcancel", onTouchEnd);
    scroller.addEventListener("pointerdown", onPointerDown);
    scroller.addEventListener("pointermove", onPointerMove);
    scroller.addEventListener("pointerup", endDrag);
    scroller.addEventListener("pointercancel", endDrag);
    scroller.addEventListener("mousedown", onMouseDown);
    scroller.addEventListener("dblclick", onDoubleClick);
    return () => {
      window.clearTimeout(rest);
      cancelAnimationFrame(glide.current);
      followScroll.cancel();
      scroller.removeEventListener("scroll", followScroll.schedule);
      scroller.removeEventListener("wheel", onWheel);
      scroller.removeEventListener("touchstart", onTouchStart);
      scroller.removeEventListener("touchmove", onTouchMove);
      scroller.removeEventListener("touchend", onTouchEnd);
      scroller.removeEventListener("touchcancel", onTouchEnd);
      scroller.removeEventListener("pointerdown", onPointerDown);
      scroller.removeEventListener("pointermove", onPointerMove);
      scroller.removeEventListener("pointerup", endDrag);
      scroller.removeEventListener("pointercancel", endDrag);
      scroller.removeEventListener("mousedown", onMouseDown);
      scroller.removeEventListener("dblclick", onDoubleClick);
    };
  }, [focus, glideTo, paper, paperAt, scrollerRef, settle, show, showRange]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey) return;
      if (event.key === "+" || event.key === "=") step(1);
      else if (event.key === "-") step(-1);
      else if (event.key === "0") fit("width");
      else return;
      // The paper zooms, not the app around it.
      event.preventDefault();
    };
    root.addEventListener("keydown", onKeyDown);
    return () => root.removeEventListener("keydown", onKeyDown);
  }, [fit, rootRef, step]);

  const holdSheet = useCallback((index: number, node: HTMLElement | null) => {
    if (node) sheets.current.set(index, node);
    else sheets.current.delete(index);
  }, []);

  const lowest = view ? lowestZoom(pages, view) : zoom;
  return {
    layout,
    zoom,
    density: view?.density ?? 1,
    range,
    canZoomIn: stepZoom(zoom, 1, lowest) !== null,
    canZoomOut: stepZoom(zoom, -1, lowest) !== null,
    step,
    fit,
    reset,
    holdSheet,
  };
}

function zoomOf(
  wanted: Zoom,
  pages: readonly PdfSize[],
  view: PdfView,
  focus?: PdfRegion,
): number {
  if (wanted.fit === "width") return fitWidthZoom(pages, view, focus);
  return wanted.fit === "page"
    ? fitPageZoom(pages, view)
    : clampZoom(wanted.zoom, pages, view);
}

function openingPoint(page: number, focus?: PdfRegion): PdfPoint {
  return { page, x: focus?.left ?? 0, y: page === 0 ? (focus?.top ?? 0) : 0 };
}
