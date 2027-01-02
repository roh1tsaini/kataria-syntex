/**
 * The page's half of this PC as a print station: it reads the record with the
 * person's own sign-in and makes the same PDF the viewer shows. Loaded with the
 * first job (`platform-station.ts`).
 */
import { ApiError } from "@kataria-syntex/app-core/api";
import { readOperationRecord } from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { ChallanRegisterRecord } from "@kataria-syntex/shared/challan";
import type {
  PrintFailure,
  StationJob,
} from "@kataria-syntex/shared/printing-core";
import { hasLabels } from "./challan-paper";
import { forgetPaperSources, recordLabels, recordPdf } from "./operation-print";
import { arrangePdf } from "./pdf/arrange-pdf";

type Made = { title: string; bytes: Uint8Array<ArrayBuffer> };

async function readRecord({
  kind,
  company,
  record: id,
}: StationJob): Promise<ChallanRegisterRecord | null> {
  if (kind === "challan") {
    const { record } = await readOperationRecord("challan", company, id);
    return { kind, ...record };
  }
  const { record } = await readOperationRecord("job_work", company, id);
  // Job work without a challan has no paper.
  return record.challanNo ? { kind, ...record } : null;
}

export async function makeStationPdf(
  job: StationJob,
): Promise<Made | { failure: PrintFailure }> {
  if (!useAuth.getState().user) return { failure: "signed_out" };
  try {
    const record = await readRecord(job);
    const { document } = job;
    const labels = document === "branded" || document === "plain";
    if (!record || (labels && !hasLabels(record)))
      return { failure: "not_found" };
    // The terms or a name may have been changed on another device just now.
    await forgetPaperSources(job.company);
    const file = labels
      ? await recordLabels(record, document === "branded")
      : await recordPdf(record, { triplicate: document === "challan_3" });
    const bytes = await arrangePdf(file.bytes, document, job.options);
    return bytes ? { title: file.title, bytes } : { failure: "pages" };
  } catch (error) {
    if (!(error instanceof ApiError)) return { failure: "failed" };
    if (error.status === 401) return { failure: "signed_out" };
    if (error.status === 403) return { failure: "no_access" };
    return { failure: error.status === 404 ? "not_found" : "failed" };
  }
}
