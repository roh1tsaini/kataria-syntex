import type { PrintPaper } from "@kataria-syntex/shared/print-paper";

/** The view a PDF opens in: as wide as its room, one whole page, or a size. */
export type Zoom =
  { fit: "width" } | { fit: "page" } | { fit: "free"; zoom: number };

/** Kept on this device, one for each paper, because their sizes differ. */
const KEY = "threads-pdf-zoom.v1";

function readAll(): Record<string, unknown> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return saved && typeof saved === "object" && !Array.isArray(saved)
      ? { ...saved }
      : {};
  } catch {
    return {};
  }
}

/** The zoom someone last set for this paper here, else the whole width. */
export function readPdfZoom(paper: PrintPaper): Zoom {
  const saved = readAll()[paper];
  if (saved === "page") return { fit: "page" };
  // The viewer holds it inside its own limits.
  return typeof saved === "number" && Number.isFinite(saved) && saved > 0
    ? { fit: "free", zoom: saved }
    : { fit: "width" };
}

/** Fitting the width is how a PDF opens anyway, so it only forgets. */
export function savePdfZoom(paper: PrintPaper, zoom: Zoom): void {
  const all = readAll();
  if (zoom.fit === "width") delete all[paper];
  else
    all[paper] =
      zoom.fit === "page" ? "page" : Math.round(zoom.zoom * 1000) / 1000;
  try {
    if (Object.keys(all).length) localStorage.setItem(KEY, JSON.stringify(all));
    else localStorage.removeItem(KEY);
  } catch {
    // Without storage it lasts as long as the page does.
  }
}
