import { printPdf, sharePdf } from "@kataria-syntex/app-core/adapter";
import type { PdfShareTarget } from "@kataria-syntex/app-core/adapter";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { ChallanRegisterRecord } from "@kataria-syntex/shared/challan";
import { toastError } from "@kataria-syntex/app-core/toast";
import { openWhatsAppTab } from "./open-whatsapp";
import type { PdfFile } from "./pdf/pdf-file";

/** A saved challan of any type, as the register and its view hold it. */
export type PaperRecord = ChallanRegisterRecord;

/** The PDF code loads with the first paper, never with a list. */
const loadPrint = () => import("./operation-print");

/** The one PDF that is viewed, printed and shared. */
export async function challanPaper(
  record: PaperRecord,
  options: { triplicate?: boolean } = {},
): Promise<PdfFile> {
  const { challanRecordPdf, jobWorkRecordPdf } = await loadPrint();
  return record.kind === "job_work"
    ? jobWorkRecordPdf(record, options)
    : challanRecordPdf(record, options);
}

/** For `warmLater`: what draws a paper, ready before the first one opens. */
export async function warmChallanPaper(): Promise<void> {
  await Promise.all([loadPrint(), import("./pdf/challan-pdf")]);
}

type Paper = PdfFile | (() => Promise<PdfFile>);
const ready = (paper: Paper) =>
  typeof paper === "function" ? paper() : Promise.resolve(paper);

/** Closing the print window is an answer, not a failure. */
export async function printPaper(paper: Paper): Promise<void> {
  try {
    await printPdf(await ready(paper));
  } catch (error) {
    toastError("Could not print the challan", friendlyError(error));
  }
}

export async function sharePaper(
  paper: Paper,
  target: PdfShareTarget,
  navigate: (path: string) => void,
): Promise<void> {
  try {
    const result = await sharePdf(await ready(paper), target);
    if (result === "done" && target === "whatsapp") openWhatsAppTab(navigate);
  } catch (error) {
    toastError(
      target === "save"
        ? "Could not save the challan"
        : "Could not share the challan",
      friendlyError(error),
    );
  }
}
