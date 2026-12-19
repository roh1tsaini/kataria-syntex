/**
 * Small, pure helpers shared by the printed documents (delivery challan,
 * carton stickers and the sales challan report). Paper uses the trade's own
 * number and date shapes, which differ from the screen formatters on purpose.
 */

/** Escapes text for HTML element content and quoted attribute values. */
export function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ] ?? char,
  );
}

/** Paper weights always show three decimals ("36.650"), like the real pads. */
export function printKg(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "";
  return (Math.round(value * 1000) / 1000 + 0).toFixed(3);
}

function dateParts(iso: string): [string, string, string] | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return match ? [match[1], match[2], match[3]] : null;
}

/** "2026-08-08" becomes "08-08-26", the challan pad's date shape. */
export function printShortDate(iso: string): string {
  const parts = dateParts(iso);
  return parts ? `${parts[2]}-${parts[1]}-${parts[0].slice(2)}` : iso;
}

/** "2026-08-08" becomes "08-08-2026", the report's date shape. */
export function printLongDate(iso: string): string {
  const parts = dateParts(iso);
  return parts ? `${parts[2]}-${parts[1]}-${parts[0]}` : iso;
}

/**
 * Indian financial year key of a calendar day: 1 April starts a new year, so
 * "2026-03-31" is "2025-26" and "2026-04-01" is "2026-27".
 */
export function financialYearKey(iso: string): string {
  const parts = dateParts(iso);
  if (!parts) return "";
  const year = Number(parts[0]);
  const start = Number(parts[1]) >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/**
 * Indian financial year label of a calendar day: 1 April starts a new year, so
 * "2026-03-31" is "FY 2025-26" and "2026-04-01" is "FY 2026-27".
 */
export function financialYearLabel(iso: string): string {
  const key = financialYearKey(iso);
  return key ? `FY ${key}` : "";
}

/**
 * Screen form of a financial year label: a non-breaking space binds the FY tag
 * to its year range, so a wrapped line never orphans "FY" from "2026-27".
 * Stored records, queries and paper keep `financialYearLabel`'s plain space;
 * only rendered text passes through here.
 */
export function financialYearDisplay(label: string): string {
  return label.replace(/^FY /, "FY\u00a0");
}

/**
 * Box numbers come from one global sequence stored as `BOX-1596`. Paper
 * prints the plain running number (`1596`), the way cartons are marked.
 */
export function printBoxNo(boxNo: string): string {
  return boxNo.replace(/^BOX-/i, "");
}

/** A carton may contain several lots. Count it once, plus any loose bags. */
export function packageCount(
  rows: readonly { boxNo: string; bags: number | null }[],
): number {
  const boxes = new Set<string>();
  let bags = 0;
  for (const row of rows) {
    if (row.boxNo) boxes.add(row.boxNo);
    else bags += row.bags ?? 0;
  }
  return boxes.size + bags;
}

/** Box No. cell: the carton number, or the bag count of a loose row. */
export function boxCell(boxNo: string, bags: number | null): string {
  return boxNo || (bags ? `${bags} ${bags === 1 ? "bag" : "bags"}` : "");
}

/** Joins the filled parts with a separator and drops the blanks. */
export function joinFilled(
  parts: readonly (string | null | undefined)[],
  separator: string,
): string {
  return parts
    .map((part) => part?.trim() ?? "")
    .filter(Boolean)
    .join(separator);
}

/**
 * Shared document head: script-free, no remote resources, light paper colors
 * from the system palette so screen themes never reach the printout.
 */
export function printDocumentShell(
  title: string,
  css: string,
  body: string,
): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="light"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escapeHtml(title)}</title><style>*{box-sizing:border-box}html,body{margin:0;padding:0;color:CanvasText;background:Canvas}body{font-family:Arial,Helvetica,sans-serif;font-variant-numeric:tabular-nums;-webkit-text-size-adjust:none;text-size-adjust:none}p,h1,h2,h3{margin:0}${css}</style></head><body>${body}</body></html>`;
}
