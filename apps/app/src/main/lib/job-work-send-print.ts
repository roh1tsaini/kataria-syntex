import { JOB_WORK_SERIES } from "@kataria-syntex/shared/challan-core";
import type { JobWorkSendRecord } from "@kataria-syntex/shared/challan";
import { deliveryChallanHtml } from "@kataria-syntex/shared/delivery-challan-html";
import { colorMap, jobWorkSendView } from "@kataria-syntex/shared/challan-view";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import { printDocument } from "@kataria-syntex/app-core/adapter";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { savedPartyMaster, seriesTerms } from "@/lib/operation-print";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import { useMasters } from "@/store/masters";

async function fetchMasters(kind: MasterKind): Promise<MasterRecord[]> {
  const account = registerAccountKey(useAuth.getState().user);
  const result = await appQueryClient.fetchQuery(
    masterListQuery(account, kind),
  );
  return result.records;
}

/**
 * Prints one saved send as the shared A5 job-work slip. The same HTML prints
 * on web, desktop and Android, and the challan view model keeps the layout
 * shared with sales challans.
 */
export async function printJobWorkSendSlip(
  record: JobWorkSendRecord,
): Promise<void> {
  const [companies, parties, colors, terms] = await Promise.all([
    fetchMasters("company"),
    fetchMasters("party"),
    fetchMasters("color"),
    seriesTerms(record.companyId, JOB_WORK_SERIES.send, record.date),
  ]);
  const companyName =
    useMasters.getState().companies.find((row) => row.id === record.companyId)
      ?.name ?? "";
  const view = jobWorkSendView(record, {
    company: companies.find((row) => row.id === record.companyId),
    companyName,
    jobWorker:
      parties.find((row) => row.id === record.jobWorkerId) ??
      savedPartyMaster(record.jobWorkerId, record.jobWorkerName, {
        id: record.deliveryLocationId ?? "",
        title: record.deliveryLocationTitle,
        label: record.deliveryLocationLabel,
      }),
    colors: colorMap(colors),
    // The JW1 series prints its own terms when set; blank prints no terms.
    seriesTerms: terms || null,
  });
  await printDocument(
    deliveryChallanHtml(view),
    `Job Work Challan ${record.sendNo}`,
    "a5-landscape",
  );
}
