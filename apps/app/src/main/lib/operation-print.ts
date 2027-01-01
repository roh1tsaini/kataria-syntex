/**
 * Saved challans as PDFs: load the firm, party and shade masters, map the
 * record into its view model and draw it. Viewing, printing and sharing all
 * take this one file, so what is seen is what prints on every shell.
 */
import { printPdf } from "@kataria-syntex/app-core/adapter";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type { ChallanRegisterRecord } from "@kataria-syntex/shared/challan";
import { useMasters } from "@/store/masters";
import type { DeliveryChallanView } from "@kataria-syntex/shared/challan-paper";
import { safeFileStem } from "@kataria-syntex/shared/file-name";
import {
  colorMap,
  deliveryChallanView,
  jobWorkView,
} from "@kataria-syntex/shared/challan-view";
import type { JobWorkRecord } from "@kataria-syntex/shared/job-work-flow";
import { challanTypesQuery } from "./challan-types";
import { appQueryClient, registerAccountKey } from "./query";
import { masterListQuery } from "./masters-api";
import { CHALLAN_SHEET, type PdfFile } from "./pdf/pdf-file";

async function masters(kind: MasterKind): Promise<MasterRecord[]> {
  const account = registerAccountKey(useAuth.getState().user);
  const result = await appQueryClient.fetchQuery(
    masterListQuery(account, kind),
  );
  return result.records;
}

/**
 * The type's own terms, or blank when it has none or was deleted. Printing
 * never waits on this: a failed read prints without terms.
 */
async function typeTerms(
  companyId: string,
  typeId: string | null,
  date: string,
): Promise<string> {
  const account = registerAccountKey(useAuth.getState().user);
  if (!account || !typeId) return "";
  try {
    const result = await appQueryClient.fetchQuery(
      challanTypesQuery(account, companyId, date),
    );
    return result.types.find((type) => type.id === typeId)?.terms ?? "";
  } catch {
    return "";
  }
}

/** The drawing code and its PDF library load with the first challan. */
async function challanFile(view: DeliveryChallanView): Promise<PdfFile> {
  const { challanPdf } = await import("./pdf/challan-pdf");
  const title = `${view.title} ${view.number}`;
  return {
    title,
    fileName: `${safeFileStem(title)}.pdf`,
    ...CHALLAN_SHEET,
    bytes: await challanPdf(view),
  };
}

/**
 * Any saved challan on the shared A5 paper. Names and addresses are the saved
 * ones, so a record prints the same after its master is deleted. A job work
 * without a challan has nothing to print.
 */
export async function recordPdf(
  record: ChallanRegisterRecord,
  options: { triplicate?: boolean } = {},
): Promise<PdfFile> {
  const { companyId, typeId, date } = record;
  const [companies, parties, colors, terms] = await Promise.all([
    masters("company"),
    masters("party"),
    masters("color"),
    typeTerms(companyId, typeId, date),
  ]);
  const sources = {
    company: companies.find((row) => row.id === companyId),
    companyName:
      useMasters.getState().companies.find((row) => row.id === companyId)
        ?.name ?? "",
    colors: colorMap(colors),
    typeTerms: terms,
  };
  const partyOf = (id: string) => parties.find((row) => row.id === id);
  return challanFile(
    record.kind === "job_work"
      ? jobWorkView(
          record,
          { ...sources, jobWorker: partyOf(record.jobWorkerId) },
          options,
        )
      : deliveryChallanView(
          record,
          { ...sources, party: partyOf(record.partyId) },
          options,
        ),
  );
}

export async function printJobWorkRecord(record: JobWorkRecord): Promise<void> {
  await printPdf(await recordPdf({ kind: "job_work", ...record }));
}
