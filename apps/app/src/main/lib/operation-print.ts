/**
 * Print actions for saved challans: load the firm, party and shade masters,
 * map the record into its view model and hand the document to the host print
 * dialog. The same HTML prints on web, desktop and Android.
 */
import { printDocument } from "@kataria-syntex/app-core/adapter";
import {
  listChallanSeriesSettings,
  listOperationRegister,
  type OperationCursor,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type { ChallanRecord } from "@kataria-syntex/shared/challan";
import type { ChallanRegisterCriteria } from "@kataria-syntex/shared/challan-core";
import { useMasters } from "@/store/masters";
import { deliveryChallanHtml } from "@kataria-syntex/shared/delivery-challan-html";
import { dispatchReportHtml } from "./dispatch-report-html";
import {
  colorMap,
  deliveryChallanView,
  dispatchReportView,
  firmFromMaster,
} from "./operation-print-models";
import { jobWorkView } from "@kataria-syntex/shared/challan-view";
import type { JobWorkRecord } from "@kataria-syntex/shared/job-work-flow";
import { JOB_WORK_SERIES } from "@kataria-syntex/shared/challan-core";
import { printLongDate } from "@kataria-syntex/shared/print-format";
import { appQueryClient, registerAccountKey } from "./query";
import { masterListQuery } from "./register-queries";

async function masters(kind: MasterKind): Promise<MasterRecord[]> {
  const account = registerAccountKey(useAuth.getState().user);
  const result = await appQueryClient.fetchQuery(
    masterListQuery(account, kind),
  );
  return result.records;
}

function companyName(companyId: string) {
  return (
    useMasters.getState().companies.find((row) => row.id === companyId)?.name ??
    ""
  );
}

async function firm(companyId: string) {
  const companies = await masters("company");
  return firmFromMaster(
    companies.find((row) => row.id === companyId),
    companyName(companyId),
  );
}

/**
 * The printed terms for one series: the series' own terms when set, blank
 * otherwise so no terms section prints.
 * Returns blank when series settings have not loaded, so printing never
 * blocks on a settings request.
 */
export async function seriesTerms(
  companyId: string,
  seriesCode: string,
  date: string,
): Promise<string> {
  const account = registerAccountKey(useAuth.getState().user);
  if (!account) return "";
  try {
    const result = await appQueryClient.fetchQuery({
      queryKey: [
        "operations",
        account,
        companyId,
        "challan",
        "series-settings",
        date,
      ],
      queryFn: ({ signal }) =>
        listChallanSeriesSettings(companyId, date, signal),
      staleTime: 30_000,
    });
    return (
      result.settings.find((row) => row.series === seriesCode)?.terms ?? ""
    );
  } catch {
    return "";
  }
}

/** A saved party snapshot for reprinting records after the master is deleted. */
export function savedPartyMaster(
  id: string,
  name: string,
  delivery?: { id: string; label: string } | null,
): MasterRecord {
  return {
    kind: "party",
    id,
    name,
    gstin: "",
    mobile: "",
    locations:
      delivery?.id && delivery.label
        ? [
            {
              id: delivery.id,
              address: delivery.label,
            },
          ]
        : [],
  };
}

export async function printChallanRecord(
  record: ChallanRecord,
  options: { triplicate?: boolean } = {},
): Promise<void> {
  const [companies, parties, colors, terms] = await Promise.all([
    masters("company"),
    masters("party"),
    masters("color"),
    seriesTerms(record.companyId, record.seriesCode, record.date),
  ]);
  const partyById = new Map(parties.map((row) => [row.id, row]));
  const party =
    partyById.get(record.partyId) ??
    savedPartyMaster(record.partyId, record.partyName, {
      id: record.deliveryLocationId ?? "",
      label: record.deliveryLocationLabel,
    });
  const view = deliveryChallanView(
    record,
    {
      company: companies.find((row) => row.id === record.companyId),
      companyName: companyName(record.companyId),
      party,
      colors: colorMap(colors),
      // A series with its own terms prints them; blank prints no terms section.
      seriesTerms: terms || null,
    },
    { triplicate: options.triplicate },
  );
  await printDocument(
    deliveryChallanHtml(view),
    `Challan ${record.challanNo}`,
    "a5-landscape",
  );
}

/**
 * Prints a new `job_work` record using the shared A5 two-up challan layout,
 * grouped by lot. Refuses "No challan" records.
 */
export async function printJobWorkRecord(
  record: JobWorkRecord,
  options: { triplicate?: boolean } = {},
): Promise<void> {
  if (!record.makeChallan || !record.challanNo) {
    throw new Error("no_challan");
  }
  const [companies, parties, colors, terms] = await Promise.all([
    masters("company"),
    masters("party"),
    masters("color"),
    seriesTerms(record.companyId, JOB_WORK_SERIES.send, record.date),
  ]);
  const partyById = new Map(parties.map((row) => [row.id, row]));
  const jobWorker =
    partyById.get(record.jobWorkerId) ??
    savedPartyMaster(record.jobWorkerId, record.jobWorkerName, {
      id: record.deliveryLocationId ?? "",
      label: record.deliveryLocationLabel,
    });
  const view = jobWorkView(
    record,
    {
      company: companies.find((row) => row.id === record.companyId),
      companyName: companyName(record.companyId),
      jobWorker,
      colors: colorMap(colors),
      seriesTerms: terms || null,
    },
    { triplicate: options.triplicate },
  );
  await printDocument(
    deliveryChallanHtml(view),
    `Job Work Challan ${record.challanNo}`,
    "a5-landscape",
  );
}

/** Enough for years of daily dispatch in one report; narrower dates beyond it. */
const REPORT_PAGE_LIMIT = 100;

function stamp(now: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${printLongDate(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`)} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/**
 * Sales challan report for the register's current search and dates: every
 * matching delivery challan, loaded page by page from the server.
 */
export async function printSalesChallanReport(
  criteria: Omit<ChallanRegisterCriteria, "challanType" | "sort" | "direction">,
): Promise<void> {
  const records: ChallanRecord[] = [];
  let cursor: OperationCursor | undefined;
  for (let page = 0; ; page += 1) {
    if (page === REPORT_PAGE_LIMIT)
      throw new Error("Too many challans for one report. Choose fewer dates.");
    const result = await listOperationRegister(
      "challan",
      { ...criteria, challanType: "delivery", sort: "date", direction: "asc" },
      cursor,
    );
    records.push(...result.records);
    if (!result.next) break;
    cursor = result.next;
  }
  const [firmDetails, colors] = await Promise.all([
    firm(criteria.company),
    masters("color"),
  ]);
  const view = dispatchReportView(records, {
    firmName: firmDetails.name,
    from: criteria.first,
    to: criteria.last,
    printedAt: stamp(new Date()),
    colors: colorMap(colors),
  });
  await printDocument(
    dispatchReportHtml(view),
    "Sales challan report",
    "a4-landscape",
  );
}
