/**
 * Print actions for saved challans: load the firm, party and shade masters,
 * map the record into its view model and hand the document to the host print
 * dialog. The same HTML prints on web, desktop and Android.
 */
import { printDocument } from "@kataria-syntex/app-core/adapter";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type { ChallanRecord } from "@kataria-syntex/shared/challan";
import { useMasters } from "@/store/masters";
import { deliveryChallanHtml } from "@kataria-syntex/shared/delivery-challan-html";
import {
  colorMap,
  deliveryChallanView,
  jobWorkView,
} from "@kataria-syntex/shared/challan-view";
import type { JobWorkRecord } from "@kataria-syntex/shared/job-work-flow";
import { challanTypesQuery } from "./challan-types";
import { appQueryClient, registerAccountKey } from "./query";
import { masterListQuery } from "./masters-api";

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

/** A saved party snapshot for reprinting records after the master is deleted. */
function savedPartyMaster(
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
    typeTerms(record.companyId, record.typeId, record.date),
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
      typeTerms: terms || null,
    },
    { triplicate: options.triplicate },
  );
  await printDocument(
    deliveryChallanHtml(view),
    `${record.typeName} ${record.challanNo}`,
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
    typeTerms(record.companyId, record.typeId, record.date),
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
      typeTerms: terms || null,
    },
    { triplicate: options.triplicate },
  );
  await printDocument(
    deliveryChallanHtml(view),
    `${record.typeName} ${record.challanNo}`,
    "a5-landscape",
  );
}
