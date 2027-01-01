/**
 * What the main process accepts as a PDF from the renderer. Pure (no Electron
 * import) so unit tests cover every rule here. The renderer never hands over a
 * path: it sends finished bytes with a title and a file name.
 */
import { safeFileStem } from "@kataria-syntex/shared/file-name";
import {
  isPrintPaper,
  type PrintPaper,
} from "@kataria-syntex/shared/print-paper";

/** Largest PDF the bridge takes, in bytes (20 MB). A challan is a few KB. */
export const MAX_PDF_BYTES = 20 * 1024 * 1024;
/** Document title, in characters. A type name and a full number fit. */
export const MAX_PDF_TITLE_CHARS = 200;

const PDF_HEADER = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

export type PdfRequest = {
  title: string;
  /** Safe on every file system, ending in `.pdf`. */
  fileName: string;
  paper: PrintPaper;
  bytes: Uint8Array<ArrayBuffer>;
};

export function isPdfBytes(value: unknown): value is Uint8Array<ArrayBuffer> {
  return (
    value instanceof Uint8Array &&
    value.byteLength <= MAX_PDF_BYTES &&
    PDF_HEADER.every((byte, index) => value[index] === byte)
  );
}

export function isPdfTitle(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim() !== "" &&
    value.length <= MAX_PDF_TITLE_CHARS
  );
}

/** Validates the renderer payload. Returns null for anything off-contract. */
export function parsePdfRequest(raw: unknown): PdfRequest | null {
  if (raw === null || typeof raw !== "object") return null;
  const { title, fileName, paper, bytes } = raw as Record<string, unknown>;
  if (!isPdfTitle(title) || !isPrintPaper(paper) || !isPdfBytes(bytes))
    return null;
  if (typeof fileName !== "string") return null;
  return {
    title,
    fileName: `${safeFileStem(fileName.replace(/\.pdf$/i, ""))}.pdf`,
    paper,
    bytes,
  };
}
