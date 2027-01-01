/**
 * Local Dev mode History. The server writes an entry inside each change; Dev
 * mode reaches the same shape by comparing the stored records before and after
 * a write. Never imported by production builds.
 */
import {
  HISTORY_RETENTION_DAYS,
  type HistoryAction,
  type HistoryArea,
  type HistoryChange,
  type HistoryEntry,
  type HistoryPage,
  type HistoryQuery,
} from "@kataria-syntex/shared/history";
import { challanTypeTitle } from "@kataria-syntex/shared/challan-core";
import { fmtDay } from "@kataria-syntex/shared/format";
import { indiaDayEnd, indiaDayStart } from "@kataria-syntex/shared/india-time";
import { formatPhone } from "@kataria-syntex/shared/phone";
import type { DevStateSnapshot } from "./state-store.ts";

/** A stored entry keeps the firm id, so the firm filter can match it. */
export type DevHistoryEntry = HistoryEntry & { companyId: string | null };

/** A record's shown values by plain-English field name. Null is blank. */
export type Fields = Record<string, string | null>;

export type DevChange = {
  area: HistoryArea;
  action: HistoryAction;
  title: string;
  companyId?: string | null;
  changes?: HistoryChange[];
};

const PAGE_SIZE = 50;

export function fieldChanges(before: Fields, after: Fields): HistoryChange[] {
  const names = new Set([...Object.keys(after), ...Object.keys(before)]);
  return [...names].flatMap((field) => {
    const from = before[field] || null;
    const to = after[field] || null;
    return from === to ? [] : [{ field, before: from, after: to }];
  });
}

const day = (value: string | null) => (value ? fmtDay(value) : null);
const text = (value: string | number | null | undefined) =>
  value === null || value === undefined || value === "" ? null : String(value);

type Tracked = {
  area: HistoryArea;
  title: string;
  companyId: string | null;
  deleted: boolean;
  fields: Fields;
};

const MASTER_TITLES = {
  company: "Company",
  party: "Party",
  quality: "Denier",
  color: "Color",
  tare_item: "Tare item",
} as const;

/** Every record a person can change, keyed so two snapshots line up. */
function tracked(snapshot: DevStateSnapshot): Map<string, Tracked> {
  const records = new Map<string, Tracked>();
  for (const { record, deletedAt } of snapshot.masters) {
    const fields: Fields = { Name: record.name };
    if (record.kind === "company")
      Object.assign(fields, {
        Address: text(record.address),
        Phones: text(record.phones.map(formatPhone).join(", ")),
        Email: text(record.email),
        "GST number": text(record.gstin),
        PAN: text(record.pan),
      });
    if (record.kind === "party")
      Object.assign(fields, {
        Phone: text(record.mobile ? formatPhone(record.mobile) : ""),
        "GST number": text(record.gstin),
        Addresses: text(record.locations.map((row) => row.address).join("; ")),
      });
    if (record.kind === "tare_item")
      Object.assign(fields, {
        "Weight (kg)": text(record.weightKg),
        "Applies to": record.appliesTo,
      });
    records.set(`master:${record.id}`, {
      area: "masters",
      title: `${MASTER_TITLES[record.kind]} ${record.name}`,
      companyId: null,
      deleted: deletedAt !== null,
      fields,
    });
  }
  for (const recipe of snapshot.colorRecipes)
    records.set(`recipe:${recipe.id}`, {
      area: "color_recipes",
      title: `Color recipe ${recipe.denier} ${recipe.colorName}`,
      companyId: null,
      deleted: recipe.deletedAt !== null,
      fields: {
        Denier: recipe.denier,
        Color: recipe.colorName,
        Note: text(recipe.note),
        Swatch: text(recipe.swatchHex),
      },
    });
  for (const { order, deletedAt } of snapshot.orders)
    records.set(`order:${order.id}`, {
      area: "orders",
      title: `Order ${order.orderNo}`,
      companyId: order.companyId,
      deleted: deletedAt !== null,
      fields: {
        Party: order.partyName,
        "Order date": day(order.date),
        Address: order.deliveryLocationAddress,
        Denier: order.denier,
        Color: order.colorName,
        "Job worker": order.jobWorkerName,
        "Target kg": text(order.targetKg),
        "Target cones": text(order.targetCones),
        Notes: order.notes,
        Status: order.status,
      },
    });
  for (const [companyId, settings] of Object.entries(snapshot.orderNumbering))
    records.set(`order-numbering:${companyId}`, {
      area: "orders",
      title: "Order numbers",
      companyId,
      deleted: false,
      fields: {
        Prefix: text(settings.prefix),
        Suffix: text(settings.suffix),
        "Restart each financial year": settings.resetOnFinancialYear
          ? "Yes"
          : "No",
      },
    });
  for (const { id, record, deletedAt } of snapshot.operationRecords)
    records.set(`challan:${id}`, {
      area: "challans",
      title: `${record.typeName} ${record.challanNo}`,
      companyId: record.companyId,
      deleted: deletedAt !== null,
      fields: {
        "Challan number": record.challanNo,
        Date: day(record.date),
        Party: text(record.partyName),
        Address: text(record.deliveryLocationLabel),
        Boxes: text(record.totalRows),
        "Net kg": text(record.totalNetKg),
      },
    });
  for (const { record, deletedAt } of snapshot.flowRecords)
    records.set(`jobwork:${record.id}`, {
      area: "job_work",
      title: record.challanNo
        ? `${record.typeName} ${record.challanNo}`
        : "Job work without a challan",
      companyId: record.companyId,
      deleted: deletedAt !== null,
      fields: {
        "Challan number": record.challanNo ?? "No challan",
        "Job worker": record.jobWorkerName,
        Date: day(record.date),
        Remarks: text(record.remarks),
        Lots: text(record.lots.map((lot) => lot.lotNo).join(", ")),
        "Net kg": text(record.totalNetKg),
      },
    });
  for (const type of snapshot.challanTypes)
    records.set(`challan-type:${type.companyId}:${type.id}`, {
      area: "challans",
      title: challanTypeTitle(type),
      companyId: type.companyId,
      deleted: false,
      fields: {
        Name: type.name,
        Prefix: text(type.prefix),
        Suffix: text(type.suffix),
        "Restart each financial year": type.resetOnFinancialYear ? "Yes" : "No",
        Terms: text(type.terms),
      },
    });
  const lotNames = new Map<string, string>();
  for (const lot of snapshot.flowLots) {
    lotNames.set(lot.id, lot.lotNo);
    records.set(`lot:${lot.id}`, {
      area: "job_work",
      title: `Lot ${lot.lotNo}`,
      companyId: lot.companyId,
      deleted: lot.deletedAt !== null,
      fields: {
        "Closed on": text(lot.closedAt?.slice(0, 10)),
        "Lost cones": text(lot.lostCones || null),
        "Removed rejects": text(lot.rejectsRemovedCones || null),
        Orders: text(lot.allocations.length || null),
      },
    });
  }
  for (const entry of snapshot.flowReturns)
    records.set(`return:${entry.id}`, {
      area: "job_work",
      title: `Return on lot ${lotNames.get(entry.lotId) ?? ""}`.trim(),
      companyId: entry.companyId,
      deleted: false,
      fields: {
        "Return date": day(entry.date),
        "Cones back": text(entry.cones),
        "Weight (kg)": text(entry.kg),
        Rejected: text(entry.rejectedCones || null),
        Note: text(entry.note),
      },
    });
  return records;
}

/** What one write changed, in the words History shows. */
export function diffSnapshots(
  before: DevStateSnapshot,
  after: DevStateSnapshot,
): DevChange[] {
  const old = tracked(before);
  const next = tracked(after);
  const changes: DevChange[] = [];
  const add = (
    record: Tracked,
    action: HistoryAction,
    fields: HistoryChange[] = [],
  ) =>
    changes.push({
      area: record.area,
      action,
      title: record.title,
      companyId: record.companyId,
      changes: fields,
    });
  for (const [key, record] of next) {
    const previous = old.get(key);
    if (!previous) {
      // A new lot belongs to the job work entry that carries it.
      if (!key.startsWith("lot:") && !record.deleted)
        add(record, "added", fieldChanges({}, record.fields));
    } else if (record.deleted !== previous.deleted) {
      add(record, record.deleted ? "deleted" : "restored");
    } else {
      const fields = fieldChanges(previous.fields, record.fields);
      if (fields.length) add(record, "edited", fields);
    }
  }
  for (const [key, record] of old)
    if (!next.has(key) && !record.deleted && !key.startsWith("lot:"))
      add(record, "deleted");
  return changes;
}

const writeCursor = (entry: DevHistoryEntry) =>
  `${Date.parse(entry.at).toString(36)}.${entry.id}`;

/** Newest first; a later entry wins a tie on time. */
const byNewest = (a: DevHistoryEntry, b: DevHistoryEntry) =>
  b.at.localeCompare(a.at) || b.id.localeCompare(a.id);

/** `entries` is the stored list; this adds to it and reads it in pages. */
export function devHistory(
  entries: DevHistoryEntry[],
  companyName: (id: string) => string | null,
) {
  let sequence = 0;
  return {
    record(actorName: string, changes: readonly DevChange[]) {
      const at = new Date().toISOString();
      for (const change of changes) {
        if (change.action === "edited" && !change.changes?.length) continue;
        sequence += 1;
        entries.push({
          // Sortable, so entries written in the same millisecond keep order.
          id: `h${Date.now().toString(36)}${String(sequence).padStart(6, "0")}`,
          at,
          actorName,
          area: change.area,
          action: change.action,
          title: change.title,
          companyId: change.companyId ?? null,
          companyName: change.companyId ? companyName(change.companyId) : null,
          changes: change.changes ?? [],
        });
      }
    },
    list(query: HistoryQuery): HistoryPage {
      const cutoff = new Date(
        Date.now() - HISTORY_RETENTION_DAYS * 86_400_000,
      ).toISOString();
      const words = (query.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const from = query.first ? indiaDayStart(query.first) : "";
      const to = query.last ? indiaDayEnd(query.last) : "";
      const matching = entries
        .filter((entry) => {
          const haystack = `${entry.title} ${entry.actorName}`.toLowerCase();
          return (
            entry.at >= cutoff &&
            (!from || entry.at >= from) &&
            (!to || entry.at <= to) &&
            (!query.area || entry.area === query.area) &&
            (!query.action || entry.action === query.action) &&
            (!query.company || entry.companyId === query.company) &&
            words.every((word) => haystack.includes(word))
          );
        })
        .sort(byNewest);
      const start = query.cursor
        ? matching.findIndex((entry) => writeCursor(entry) === query.cursor) + 1
        : 0;
      const page = matching.slice(start, start + PAGE_SIZE);
      const last = page.at(-1);
      return {
        items: page.map(({ companyId: _companyId, ...entry }) => entry),
        nextCursor:
          last && start + PAGE_SIZE < matching.length
            ? writeCursor(last)
            : null,
      };
    },
  };
}
