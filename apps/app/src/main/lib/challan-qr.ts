/**
 * The QR code printed on a challan. It carries the document's one active
 * share link, so the paper copy and the copied link open the same live page.
 */
import {
  createJobChallanLink,
  createOperationChallanLink,
} from "@/lib/business-api";

/** Drawing resolution. Large, so the renderer's whole-pixel module grid stays
 *  even inside the printed code; the challan layout owns the paper size. */
const QR_CANVAS = 1000;
/** Plain black on white: print keeps the contrast that screen tokens lose. */
const QR_INK = "CanvasText";
const QR_PAPER = "Canvas";

/**
 * The renderer's SVG document made safe to inline in the challan HTML: its XML
 * prolog is dropped and its own canvas size gives way to the document layout.
 * A value that is not one whole SVG returns null, so printing still works.
 */
export function inlineQrSvg(raw: string): string | null {
  const svg = raw.replace(/^<\?xml[^>]*>\s*/i, "").trim();
  const close = svg.indexOf("</svg>");
  if (!svg.startsWith("<svg") || close !== svg.length - "</svg>".length)
    return null;
  return svg.replace(/<svg[^>]*>/i, (tag) =>
    tag.replace(/\s(?:width|height)="[^"]*"/gi, ""),
  );
}

/** Draws an inline SVG QR code for a verified share URL, or null on failure. */
export async function qrSvgForUrl(url: string): Promise<string | null> {
  try {
    // Lazy: only the challan printer draws a QR code.
    const { default: QRCodeStyling } = await import("qr-code-styling");
    const qr = new QRCodeStyling({
      type: "svg",
      shape: "square",
      width: QR_CANVAS,
      height: QR_CANVAS,
      margin: 0,
      data: url,
      qrOptions: { errorCorrectionLevel: "M" },
      dotsOptions: { type: "square", color: QR_INK },
      cornersSquareOptions: { type: "square", color: QR_INK },
      cornersDotOptions: { type: "square", color: QR_INK },
      backgroundOptions: { color: QR_PAPER },
    });
    const raw = await qr.getRawData("svg");
    if (!raw) return null;
    const text =
      typeof raw === "string" ? raw : "text" in raw ? await raw.text() : "";
    return text ? inlineQrSvg(text) : null;
  } catch {
    return null;
  }
}

async function qrSvgForLink(
  createLink: () => Promise<string>,
): Promise<string | null> {
  try {
    return await qrSvgForUrl(await createLink());
  } catch {
    return null;
  }
}

/**
 * The QR for a job-work send challan, or null when the link or drawing fails:
 * the challan still prints, and the screen says the code is missing.
 */
export function jobChallanQrSvg(sendId: string): Promise<string | null> {
  return qrSvgForLink(() => createJobChallanLink(sendId));
}

/**
 * The QR for a saved operation challan, or null when the link or drawing fails:
 * the challan still prints, and the screen says the code is missing.
 */
export function operationChallanQrSvg(
  challanId: string,
): Promise<string | null> {
  return qrSvgForLink(() => createOperationChallanLink(challanId));
}
