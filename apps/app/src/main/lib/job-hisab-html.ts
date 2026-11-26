import { firmFromMaster } from "@kataria-syntex/shared/challan-view";
import { jobHisabHtml } from "@kataria-syntex/shared/job-hisab-html";
import type { MasterRecord, WorkerMonthlyHisab } from "@kataria-syntex/shared";
import { printDocument } from "@kataria-syntex/app-core";

export * from "@kataria-syntex/shared/job-hisab-html";

export async function printJobHisab(
  hisab: WorkerMonthlyHisab,
  company: MasterRecord | null | undefined,
  companyName: string,
  printedAt = new Date().toISOString(),
): Promise<void> {
  const html = jobHisabHtml({
    hisab,
    firm: firmFromMaster(company, companyName),
    printedAt,
  });
  await printDocument(
    html,
    `Job Hisab ${hisab.workerName} ${hisab.month}`,
    "a4-portrait",
  );
}
