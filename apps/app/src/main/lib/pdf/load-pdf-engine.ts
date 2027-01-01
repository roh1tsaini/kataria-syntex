type PdfEngine = typeof import("./pdf-engine");

let pending: Promise<PdfEngine> | null = null;

/** The PDF reader's code, loaded once. A failed load can be tried again. */
export function loadPdfEngine(): Promise<PdfEngine> {
  pending ??= import("./pdf-engine").catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}

/** For `warmLater`: the code and its worker, ready before the first PDF. */
export async function warmPdfViewer(): Promise<void> {
  const { warmPdfEngine } = await loadPdfEngine();
  await warmPdfEngine();
}
