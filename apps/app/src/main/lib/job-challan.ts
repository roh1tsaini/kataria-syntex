import { jobChallanHtml, type JobSend } from "@kataria-syntex/shared";
import { printDocument } from "@kataria-syntex/app-core";

export async function printJobChallan(
  send: JobSend,
  perBatch: boolean,
): Promise<void> {
  await printDocument(jobChallanHtml(send, perBatch), send.number);
}
