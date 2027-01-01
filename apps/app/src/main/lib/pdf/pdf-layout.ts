import type { PrintPaper } from "@kataria-syntex/shared/print-paper";
import type { PdfRegion } from "./pdf-file";

/**
 * Where the paper stands in the viewer, as plain numbers. A zoom of 1 is the
 * paper's real size on screen (96 pixels to an inch), and every page size here
 * is in those pixels.
 */
export type PdfSize = { width: number; height: number };

/** The space kept around and between the pages. It does not grow with zoom. */
export type PdfRoom = {
  side: number;
  top: number;
  /** Clears the floating zoom controls under the last line. */
  bottom: number;
  gap: number;
};

/** The visible part of the paper area. */
export type PdfView = PdfSize & { room: PdfRoom };

export type PdfBox = PdfSize & { left: number; top: number };
export type PdfLayout = PdfSize & { boxes: readonly PdfBox[] };
export type PdfScroll = { left: number; top: number };
/** A place on the paper: a page, and shares of its width and height. */
export type PdfPoint = { page: number; x: number; y: number };

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 4;
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;
/** Two zooms closer than this show the same percent. */
const SAME_ZOOM = 0.004;

/** Pixels in one PDF point at a zoom of 1. */
export const PX_PER_POINT = 96 / 72;
const PX_PER_MM = 96 / 25.4;
const PAPER_MM = {
  a5: [148, 210],
  a4: [210, 297],
} as const;

const clamp = (value: number, low: number, high: number) =>
  Math.min(Math.max(value, low), Math.max(low, high));

export function paperSize(paper: PrintPaper): PdfSize {
  const [short, long] = PAPER_MM[paper.startsWith("a4") ? "a4" : "a5"];
  const [width, height] = paper.endsWith("landscape")
    ? [long, short]
    : [short, long];
  return { width: width * PX_PER_MM, height: height * PX_PER_MM };
}

const widest = (pages: readonly PdfSize[]) =>
  pages.reduce((most, page) => Math.max(most, page.width), 1);

/** The widest page, or the part of it a phone opens on, fills the width. */
export function fitWidthZoom(
  pages: readonly PdfSize[],
  view: PdfView,
  focus?: PdfRegion,
): number {
  const width = widest(pages) * (focus?.width || 1);
  return clamp(
    Math.max(1, view.width - 2 * view.room.side) / width,
    lowestZoom(pages, view),
    MAX_ZOOM,
  );
}

/** One whole page stands in view, clear of the controls. */
export function fitPageZoom(pages: readonly PdfSize[], view: PdfView): number {
  return Math.min(wholePageZoom(pages, view), MAX_ZOOM);
}

function wholePageZoom(pages: readonly PdfSize[], view: PdfView): number {
  const { side, top, bottom } = view.room;
  const tallest = pages.reduce((most, page) => Math.max(most, page.height), 1);
  return Math.min(
    Math.max(1, view.width - 2 * side) / widest(pages),
    Math.max(1, view.height - top - bottom) / tallest,
  );
}

/** 50 percent, or less where a whole page needs it. */
export function lowestZoom(pages: readonly PdfSize[], view: PdfView): number {
  return Math.min(MIN_ZOOM, wholePageZoom(pages, view));
}

export const clampZoom = (
  zoom: number,
  pages: readonly PdfSize[],
  view: PdfView,
) => clamp(zoom, lowestZoom(pages, view), MAX_ZOOM);

/** The next step up or down, or null at the end. */
export function stepZoom(
  zoom: number,
  direction: 1 | -1,
  lowest: number,
): number | null {
  if (direction === 1)
    return ZOOM_STEPS.find((step) => step > zoom + SAME_ZOOM) ?? null;
  const step = ZOOM_STEPS.findLast((value) => value < zoom - SAME_ZOOM);
  if (step !== undefined) return step;
  return lowest < zoom - SAME_ZOOM ? lowest : null;
}

/** What a double tap zooms to from the fitted view: twice as close. */
export const readingZoom = (fitted: number) =>
  clamp(fitted * 2, MIN_ZOOM, MAX_ZOOM);

export const zoomPercent = (zoom: number) => `${Math.round(zoom * 100)}%`;

/** One wheel or trackpad step as a zoom factor. A mouse notch reports a big
 *  delta and a trackpad pinch many small ones, so one event is capped. */
export function wheelFactor(deltaY: number, deltaMode: number): number {
  const pixels = deltaMode === 0 ? deltaY : deltaY * 16;
  return Math.exp(-clamp(pixels, -24, 24) / 100);
}

/**
 * Pages stand under each other in the middle of the width, and in the middle of
 * the height when they all fit. With `density` every edge lands on a real screen
 * pixel, so the picture is never smeared across two.
 */
export function layoutPages(
  pages: readonly PdfSize[],
  zoom: number,
  view: PdfView,
  density?: number,
): PdfLayout {
  const snap = (value: number) =>
    density ? Math.round(value * density) / density : value;
  const { side, top, bottom, gap } = view.room;
  const width = Math.max(view.width, widest(pages) * zoom + 2 * side);
  const paper =
    pages.reduce((sum, page) => sum + page.height * zoom, 0) +
    gap * Math.max(0, pages.length - 1);
  const height = Math.max(view.height, top + paper + bottom);
  let y = top + (height - (top + paper + bottom)) / 2;
  const boxes = pages.map((page) => {
    const box = {
      left: snap((width - page.width * zoom) / 2),
      top: snap(y),
      width: snap(page.width * zoom),
      height: snap(page.height * zoom),
    };
    y += page.height * zoom + gap;
    return box;
  });
  return { width, height, boxes };
}

/** The place on the paper under a place in the laid out area. */
export function pointAt(layout: PdfLayout, x: number, y: number): PdfPoint {
  let page = layout.boxes.findIndex((box) => y < box.top + box.height);
  if (page < 0) page = layout.boxes.length - 1;
  const box = layout.boxes[page];
  if (!box) return { page: 0, x: 0, y: 0 };
  return {
    page,
    x: (x - box.left) / box.width,
    y: (y - box.top) / box.height,
  };
}

/** The scroll that puts `point` of the paper at `at` in the view, as far as
 *  the edges allow. */
export function scrollTo(
  layout: PdfLayout,
  view: PdfSize,
  point: PdfPoint,
  at: { x: number; y: number },
): PdfScroll {
  const box = layout.boxes[point.page] ?? layout.boxes.at(-1);
  if (!box) return { left: 0, top: 0 };
  return {
    left: clamp(
      box.left + point.x * box.width - at.x,
      0,
      layout.width - view.width,
    ),
    top: clamp(
      box.top + point.y * box.height - at.y,
      0,
      layout.height - view.height,
    ),
  };
}

export type PdfRange = {
  /** The first and last page that show. */
  first: number;
  last: number;
  /** The page in the middle of the view, for "1 of 3". */
  current: number;
};

export function visibleRange(
  layout: PdfLayout,
  view: PdfSize,
  scroll: PdfScroll,
): PdfRange {
  const end = Math.max(0, layout.boxes.length - 1);
  const bottom = scroll.top + view.height;
  const first = layout.boxes.findIndex(
    (box) => box.top + box.height > scroll.top,
  );
  const last = layout.boxes.findLastIndex((box) => box.top < bottom);
  const from = first < 0 ? end : first;
  return {
    first: from,
    last: Math.max(from, last),
    current: pointAt(
      layout,
      scroll.left + view.width / 2,
      scroll.top + view.height / 2,
    ).page,
  };
}

/**
 * How many picture pixels a page gets. Sharp at the screen's own density, up to
 * `most` pixels, so a deep zoom never asks for more memory than a phone has.
 */
export function pictureSize(box: PdfSize, density: number, most: number) {
  const area = box.width * box.height * density * density;
  const ratio = density * Math.min(1, Math.sqrt(most / Math.max(1, area)));
  return {
    width: Math.max(1, Math.round(box.width * ratio)),
    height: Math.max(1, Math.round(box.height * ratio)),
  };
}

/** What moves a page from its laid out box to its box in a running gesture. */
export function gestureTransform(
  from: PdfBox,
  fromScroll: PdfScroll,
  to: PdfBox,
  toScroll: PdfScroll,
): string {
  const x = to.left - toScroll.left - (from.left - fromScroll.left);
  const y = to.top - toScroll.top - (from.top - fromScroll.top);
  return `translate3d(${x}px, ${y}px, 0) scale(${to.width / from.width}, ${to.height / from.height})`;
}
