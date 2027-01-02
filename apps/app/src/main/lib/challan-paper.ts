import { printPdf, sharePdf } from "@kataria-syntex/app-core/adapter";
import type { PdfShareTarget } from "@kataria-syntex/app-core/adapter";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { ChallanRegisterRecord } from "@kataria-syntex/shared/challan";
import { toastError } from "@kataria-syntex/app-core/toast";
import { openWhatsAppTab } from "./open-whatsapp";
import type { PdfFile } from "./pdf/pdf-file";
import { appQueryClient } from "./query";

/** A saved challan of any type, as the register and its view hold it. */
export type PaperRecord = ChallanRegisterRecord;

/** Each box row has a label; a challan without any has none. */
export const hasLabels = (record: PaperRecord) =>
  record.kind === "job_work"
    ? record.lots.some((lot) => lot.boxes.length > 0)
    : record.rows.length > 0;

/** The PDF code loads with the first paper, never with a list. */
const loadPrint = () => import("./operation-print");

/** The one PDF that is viewed, printed and shared. */
export async function challanPaper(
  record: PaperRecord,
  options: { triplicate?: boolean } = {},
): Promise<PdfFile> {
  return (await loadPrint()).recordPdf(record, options);
}

/** Carton labels are made only when someone asks for them. */
export async function challanLabels(
  record: PaperRecord,
  branded: boolean,
): Promise<PdfFile> {
  return (await loadPrint()).recordLabels(record, branded);
}

/** For `warmLater`: what draws a paper, ready before the first one opens. */
export async function warmChallanPaper(): Promise<void> {
  await Promise.all([loadPrint(), import("./pdf/challan-pdf")]);
}

/** Calls `changed` when someone here saves what a paper prints besides its own
 *  record: the terms, the firm or a party. Plain reads do not count. */
export function onPaperSourcesEdited(
  companyId: string,
  changed: () => void,
): () => void {
  return appQueryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated") return;
    const { action, query } = event;
    if (
      action.type !== "invalidate" &&
      !(action.type === "success" && action.manual)
    )
      return;
    const [dataset, , kind, register, part] = query.queryKey;
    if (
      (dataset === "master-list" && (kind === "company" || kind === "party")) ||
      (dataset === "operations" &&
        kind === companyId &&
        register === "challan" &&
        part === "types")
    )
      changed();
  });
}

type Paper = PdfFile | (() => Promise<PdfFile>);
type PaperName = "challan" | "labels";
const ready = (paper: Paper) =>
  typeof paper === "function" ? paper() : Promise.resolve(paper);

/** Closing the print window is an answer, not a failure. */
export async function printPaper(
  paper: Paper,
  name: PaperName = "challan",
): Promise<void> {
  try {
    await printPdf(await ready(paper));
  } catch (error) {
    toastError(`Could not print the ${name}`, friendlyError(error));
  }
}

export async function sharePaper(
  paper: Paper,
  target: PdfShareTarget,
  navigate: (path: string) => void,
  name: PaperName = "challan",
): Promise<void> {
  try {
    const result = await sharePdf(await ready(paper), target);
    if (result === "done" && target === "whatsapp") openWhatsAppTab(navigate);
  } catch (error) {
    toastError(
      target === "save"
        ? `Could not save the ${name}`
        : `Could not share the ${name}`,
      friendlyError(error),
    );
  }
}
