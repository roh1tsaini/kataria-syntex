import { jobChallanHtml, type JobSend } from "@kataria-syntex/shared";
import { printDocument } from "@kataria-syntex/app-core";
import type { WhatsAppShare } from "@/lib/platform";

export async function printJobChallan(
  send: JobSend,
  perBatch: boolean,
): Promise<void> {
  await printDocument(jobChallanHtml(send, perBatch), send.number);
}

/** Same challan document as printing, made into an A5 PDF by the host. */
export async function shareJobChallan(
  share: WhatsAppShare,
  send: JobSend,
  perBatch: boolean,
): Promise<void> {
  await share([
    {
      kind: "pdf",
      title: `Challan ${send.number}`,
      html: jobChallanHtml(send, perBatch),
    },
  ]);
}
