import { firmFromMaster } from "@kataria-syntex/shared/challan-view";
import { jobReconciliationHtml } from "@kataria-syntex/shared/job-reconciliation-html";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type { WorkerMonthlyStatement } from "@kataria-syntex/shared/worker-reconciliation";
import { printDocument } from "@kataria-syntex/app-core/adapter";

export * from "@kataria-syntex/shared/job-reconciliation-html";

export async function printJobReconciliation(
  statement: WorkerMonthlyStatement,
  company: MasterRecord | null | undefined,
  companyName: string,
  printedAt = new Date().toISOString(),
): Promise<void> {
  const html = jobReconciliationHtml({
    statement,
    firm: firmFromMaster(company, companyName),
    printedAt,
  });
  await printDocument(
    html,
    `Job work reconciliation ${statement.workerName} ${statement.month}`,
    "a4-portrait",
  );
}
