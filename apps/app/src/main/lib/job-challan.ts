import { jobChallanHtml } from "@kataria-syntex/shared/job-challan";
import type { JobSend } from "@kataria-syntex/shared/job-work";
import { printDocument } from "@kataria-syntex/app-core/adapter";
import type {
  WhatsAppShare,
  WhatsAppShareResult,
} from "@/lib/platform-whatsapp";
import { jobChallanQrSvg } from "@/lib/challan-qr";

/** Whether the challan carried its QR code; false means the link or the
 *  drawing failed and the screen explains why. */
type JobChallanResult = { withQr: boolean };
type JobChallanShareResult = JobChallanResult & WhatsAppShareResult;

/** One challan document for paper and for the WhatsApp PDF: the same shared
 *  layout, carrying this send's one active share link as a QR code. */
function challanHtml(send: JobSend, perBatch: boolean, qrSvg: string | null) {
  return jobChallanHtml(send, perBatch, qrSvg ? { qrSvg } : undefined);
}

export async function printJobChallan(
  send: JobSend,
  perBatch: boolean,
): Promise<JobChallanResult> {
  const qrSvg = await jobChallanQrSvg(send.id);
  await printDocument(challanHtml(send, perBatch, qrSvg), send.number);
  return { withQr: qrSvg !== null };
}

/** Same challan document as printing, made into an A5 PDF by the host. */
export async function shareJobChallan(
  share: WhatsAppShare,
  send: JobSend,
  perBatch: boolean,
): Promise<JobChallanShareResult> {
  const qrSvg = await jobChallanQrSvg(send.id);
  const { queued } = await share([
    {
      kind: "pdf",
      title: `Challan ${send.number}`,
      html: challanHtml(send, perBatch, qrSvg),
    },
  ]);
  return { withQr: qrSvg !== null, queued };
}
