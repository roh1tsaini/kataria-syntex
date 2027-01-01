// The PDF reader's own thread. Bundled from here so every shell serves it from
// its own files as a plain `.js`, under the same content security policy.
import "pdfjs-dist/legacy/build/pdf.worker.mjs";
