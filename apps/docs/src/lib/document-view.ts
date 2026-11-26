import {
  PAPER,
  PAPER_MARGIN_MM,
  type PaperSize,
  type SheetSpec,
} from "@/lib/challan-html";

/** CSS pixels per millimetre at the 96 dpi the browser lays the frame out at. */
export const MM = 96 / 25.4;

/** The screen zoom: fit the sheet to the available width, or a fixed scale. */
export type Zoom = "fit" | number;

/** On-screen zoom steps, 50% to 200%. Pinch zoom on touch screens still works on top. */
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export const ZOOM_MIN = ZOOM_STEPS[0];
export const ZOOM_MAX = ZOOM_STEPS[ZOOM_STEPS.length - 1];

/** Fit width never draws the sheet larger than this, so it stays a page and not a poster. */
export const FIT_MAX = 1.2;

/** The sheet in CSS pixels: page size, print margin and one page of content height. */
export function sheetPixels(paper: PaperSize, spec?: SheetSpec) {
  const size = spec
    ? { width: spec.widthMm, height: spec.heightMm }
    : PAPER[paper];
  const padding = (spec?.marginMm ?? PAPER_MARGIN_MM) * MM;
  return {
    width: size.width * MM,
    height: size.height * MM,
    padding,
    pageContent: size.height * MM - padding * 2,
  };
}

/** Fit width for a scroll area of `available` CSS pixels. */
export function fitScale(
  paper: PaperSize,
  available: number,
  spec?: SheetSpec,
): number {
  if (available <= 0) return 0;
  return Math.min(FIT_MAX, available / sheetPixels(paper, spec).width);
}

/** The next larger step, from whatever scale is showing now (including fit). */
export function zoomIn(current: number): number {
  return ZOOM_STEPS.find((step) => step > current + 0.005) ?? ZOOM_MAX;
}

/** The next smaller step, from whatever scale is showing now (including fit). */
export function zoomOut(current: number): number {
  return (
    [...ZOOM_STEPS].reverse().find((step) => step < current - 0.005) ?? ZOOM_MIN
  );
}

export const percent = (scale: number) => `${Math.round(scale * 100)}%`;

/**
 * The one preference this site keeps: the paper size, in this browser only.
 * Storage can be missing or blocked (private windows, blocked site data), so
 * every read and write is guarded and A5 is the answer when it fails.
 */
const PAPER_KEY = "kataria-docs-paper";

export function readPaperPreference(): PaperSize {
  try {
    const value = window.localStorage.getItem(PAPER_KEY);
    return value === "a4" ? "a4" : "a5";
  } catch {
    return "a5";
  }
}

export function writePaperPreference(paper: PaperSize): void {
  try {
    window.localStorage.setItem(PAPER_KEY, paper);
  } catch {
    // Not remembered in this browser; the choice still applies to this visit.
  }
}
