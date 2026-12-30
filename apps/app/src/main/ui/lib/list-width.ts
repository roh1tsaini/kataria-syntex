import { loadingRows, rememberLoadedRows } from "@/ui/lib/loaded-shape";

/**
 * How wide a short list stands on a wide screen. A one-word list stretched
 * across the window leaves its name and its menu far apart, so the list takes
 * the width its own words need, between a floor and a ceiling.
 *
 * Every figure is in pixels at the normal text size; the stylesheet multiplies
 * by `--text-scale`.
 */
/** Room for the search, the sort and the Add button on one row. */
export const LIST_MIN_W = 576;
/** Past this a long name wraps instead of stretching the list. */
export const NAME_LIST_MAX_W = 768;
export const DETAIL_LIST_MAX_W = 1120;

const NAME_PX = 15;
const DETAIL_PX = 13;
/** Both sides of a cell, and a hair so a rounded width never wraps a name. */
const CELL_PADDING = 36;
const ACTIONS_W = 84;
/** The name column's share beside a details column (masters.css). */
const NAME_SHARE = 0.32;
/** Two lists a few pixels apart read as one that twitched. */
const STEP = 16;

export type ListWords = { name: string; detail?: string };

/** `measure` answers a text's width in ems, so 1 is one font size. */
export function listWidth(
  rows: readonly ListWords[],
  hasDetails: boolean,
  measure: (text: string) => number,
): number {
  let name = 0;
  let detail = 0;
  for (const row of rows) {
    name = Math.max(name, measure(row.name) * NAME_PX);
    if (row.detail) detail = Math.max(detail, measure(row.detail) * DETAIL_PX);
  }
  const wanted = hasDetails
    ? Math.max(
        (name + CELL_PADDING) / NAME_SHARE,
        detail > 0 ? (detail + CELL_PADDING + ACTIONS_W) / (1 - NAME_SHARE) : 0,
      )
    : name + CELL_PADDING + ACTIONS_W;
  const most = hasDetails ? DETAIL_LIST_MAX_W : NAME_LIST_MAX_W;
  return Math.min(most, Math.max(LIST_MIN_W, Math.ceil(wanted / STEP) * STEP));
}

/** Measured at the size it is drawn: the typeface is wider at small sizes. */
const EM = NAME_PX;
let pen: CanvasRenderingContext2D | null | undefined;

/** A text's width in ems, in the app's own typeface at the names' weight. */
export function measureEms(text: string): number {
  pen ??= document.createElement("canvas").getContext("2d");
  if (!pen) return text.length * 0.55;
  pen.font = `500 ${EM}px ${getComputedStyle(document.body).fontFamily}`;
  return pen.measureText(text).width / EM;
}

const keyOf = (list: string) => `${list} width`;

/** The width a list had last time, so its loading frame stands at it too. */
export function rememberedListWidth(list: string): number {
  return loadingRows(keyOf(list), LIST_MIN_W, Infinity);
}

export function rememberListWidth(list: string, width: number): void {
  rememberLoadedRows(keyOf(list), width);
}
