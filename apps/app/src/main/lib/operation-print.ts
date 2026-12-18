/**
 * Print actions for saved challans and packing: load the firm, party and
 * shade masters, map the record into its view model and hand the document to
 * the host print dialog. The same HTML prints on web, desktop and Android.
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
import type {
  ChallanRecord,
  PackingRecord,
} from "@kataria-syntex/shared/packing-challan";
import type { ChallanRegisterCriteria } from "@kataria-syntex/shared/packing-challan-core";
import { useMasters } from "@/store/masters";
import { cartonStickersHtml } from "./carton-sticker-html";
import { operationChallanQrSvg } from "./challan-qr";
import { deliveryChallanHtml } from "@kataria-syntex/shared/delivery-challan-html";
import { dispatchReportHtml } from "./dispatch-report-html";
import {
  cartonStickerViews,
  colorMap,
  deliveryChallanView,
  dispatchReportView,
  firmFromMaster,
  partyPrintsName,
} from "./operation-print-models";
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
 * otherwise so the company terms (then the two standard Surat lines) apply.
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

export async function printChallanRecord(
  record: ChallanRecord,
  options: { triplicate?: boolean; includeQr?: boolean } = {},
): Promise<{ withQr: boolean }> {
  const [companies, parties, colors, qrSvg, terms] = await Promise.all([
    masters("company"),
    masters("party"),
    masters("color"),
    options.includeQr === false
      ? Promise.resolve(null)
      : operationChallanQrSvg(record.id),
    seriesTerms(record.companyId, record.seriesCode, record.date),
  ]);
  const partyById = new Map(parties.map((row) => [row.id, row]));
  const view = deliveryChallanView(
    record,
    {
      company: companies.find((row) => row.id === record.companyId),
      companyName: companyName(record.companyId),
      party: partyById.get(record.partyId),
      broker: record.brokerId ? partyById.get(record.brokerId) : undefined,
      colors: colorMap(colors),
      // A series with its own terms prints them; blank falls back to the
      // company terms (server-side shared documents) then the standard lines.
      seriesTerms: terms || null,
    },
    { triplicate: options.triplicate, qrSvg },
  );
  await printDocument(
    deliveryChallanHtml(view),
    `Challan ${record.challanNo}`,
    "a5-landscape",
  );
  return { withQr: qrSvg !== null };
}

/** A party choice for stickers, with its "name will go" flag resolved. */
export async function stickerParty(
  partyId: string | null,
): Promise<{ name: string; printName: boolean } | null> {
  if (!partyId) return null;
  const record = (await masters("party")).find((row) => row.id === partyId);
  if (!record) return null;
  return { name: record.name, printName: partyPrintsName(record) };
}

export async function printPackingStickers(
  record: PackingRecord,
  partyId: string | null,
): Promise<void> {
  const [firmDetails, party, colors] = await Promise.all([
    firm(record.companyId),
    stickerParty(partyId),
    masters("color"),
  ]);
  const stickers = cartonStickerViews(record, {
    firmName: firmDetails.name,
    party,
    colors: colorMap(colors),
  });
  if (!stickers.length) throw new Error("This entry has no packed boxes.");
  await printDocument(
    cartonStickersHtml("Carton stickers", stickers),
    "Carton stickers",
    "a4-portrait",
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
