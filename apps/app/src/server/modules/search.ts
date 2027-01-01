import {
  and,
  asc,
  desc,
  eq,
  exists,
  isNull,
  or,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { fmtDay } from "@kataria-syntex/shared/format";
import { canView, type AccessHolder } from "@kataria-syntex/shared/access";
import { NO_CHALLAN_LABEL } from "@kataria-syntex/shared/flow-core";
import { phoneSearchTerm } from "@kataria-syntex/shared/phone";
import { searchResponseSchema } from "@kataria-syntex/shared/search";
import type {
  SearchHit,
  ServerSearchCategory,
} from "@kataria-syntex/shared/search-core";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import {
  colors,
  companies,
  locations,
  operationRecords,
  orders,
  parties,
  qualities,
  tareItems,
} from "../db/schema";
import type { Database } from "../lib/db";
import { containsWord, registerWords } from "../lib/register-read";

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  open: "Open",
  completed: "Completed",
  cancelled: "Cancelled",
};
/** Results shown for one area, and for the master lists together. */
const AREA_HITS = 6;
const MASTER_HITS = 8;

type Query = { company?: string; q: string; category?: ServerSearchCategory };

const subtitle = (...parts: (string | null)[]) =>
  parts.filter(Boolean).join(" \u00b7 ") || undefined;
const withoutMarks = (column: SQLWrapper) =>
  sql`replace(replace(${column}, '-', ''), ' ', '')`;
/** A register record's saved field, read out of its JSON document. */
const recordField = (path: string) =>
  sql<
    string | null
  >`json_unquote(json_extract(${operationRecords.data}, ${sql.raw(`'${path}'`)}))`;
const recordList = (path: string) =>
  sql`cast(json_extract(${operationRecords.data}, ${sql.raw(`'${path}'`)}) as char)`;

/** Only the areas the person can view are searched, so nothing else leaks. */
export async function searchWorkspaceData(
  db: Database,
  auth: AccessHolder,
  query: Query,
) {
  const company = query.company;
  const words = registerWords(query.q);
  /** Every word is somewhere in these fields. */
  const matches = (...fields: SQLWrapper[]) =>
    and(...words.map((word) => containsWord(word, ...fields)));
  const phone = phoneSearchTerm(query.q);
  const orPhone = (column: SQLWrapper, match: ReturnType<typeof matches>) =>
    phone ? or(containsWord(phone, withoutMarks(column)), match) : match;
  /** Written numbers match with or without their spacing and dashes. */
  const compact = query.q.toLowerCase().replace(/[\s-]/g, "");
  const numberMatches = (...columns: SQLWrapper[]) =>
    compact ? containsWord(compact, ...columns.map(withoutMarks)) : undefined;
  const orderNumber = query.q.match(/^(?:ord[\s-]*)?(\d+)$/i)?.[1];
  const allowed = (category: ServerSearchCategory) =>
    (!query.category || query.category === category) && canView(auth, category);

  const searchOrders = async (companyId: string): Promise<SearchHit[]> => {
    const rows = await db
      .select({
        id: orders.id,
        orderNo: orders.orderNo,
        name: parties.name,
        colorName: colors.name,
        denier: orders.denier,
        date: orders.date,
        status: orders.status,
      })
      .from(orders)
      .leftJoin(parties, eq(parties.id, orders.partyId))
      .leftJoin(colors, eq(colors.id, orders.colorId))
      .where(
        and(
          eq(orders.companyId, companyId),
          isNull(orders.deletedAt),
          or(
            numberMatches(orders.orderNo),
            orderNumber ? eq(orders.number, Number(orderNumber)) : undefined,
            matches(
              orders.orderNo,
              parties.name,
              orders.denier,
              colors.name,
              orders.notes,
            ),
          ),
        ),
      )
      .orderBy(desc(orders.date), desc(orders.id))
      .limit(AREA_HITS);
    return rows.map((row) => ({
      id: row.id,
      category: "orders",
      title: row.orderNo,
      subtitle: subtitle(
        row.name,
        [row.denier, row.colorName].filter(Boolean).join(" "),
        fmtDay(row.date),
      ),
      badge: ORDER_STATUS_LABELS[row.status as OrderStatus] ?? row.status,
      href: `/orders?task=detail:${row.id}`,
    }));
  };

  /** Only what a hit shows travels, never the whole saved record. */
  const searchRecords = (
    kind: "job_work" | "challan",
    companyId: string,
    match: ReturnType<typeof matches>,
  ) =>
    db
      .select({
        id: operationRecords.id,
        date: operationRecords.date,
        challanNo: sql<
          string | null
        >`nullif(${recordField("$.challanNo")}, 'null')`,
        name:
          kind === "job_work"
            ? recordField("$.jobWorkerName")
            : recordField("$.partyName"),
        typeName: recordField("$.typeName"),
      })
      .from(operationRecords)
      .where(
        and(
          eq(operationRecords.kind, kind),
          eq(operationRecords.companyId, companyId),
          isNull(operationRecords.deletedAt),
          match,
        ),
      )
      .orderBy(desc(operationRecords.date), desc(operationRecords.id))
      .limit(AREA_HITS);

  const searchJobWork = async (companyId: string): Promise<SearchHit[]> => {
    const boxes = recordList("$.lots[*].boxes[*].boxNo");
    const challanNo = recordField("$.challanNo");
    const rows = await searchRecords(
      "job_work",
      companyId,
      or(
        numberMatches(challanNo, boxes),
        matches(
          challanNo,
          recordField("$.jobWorkerName"),
          recordField("$.financialYear"),
          recordField("$.remarks"),
          recordList("$.lots[*].lotNo"),
          recordList("$.lots[*].denier"),
          recordList("$.lots[*].colorLabel"),
          boxes,
        ),
      ),
    );
    return rows.map((row) => ({
      id: row.id,
      category: "job_work",
      title: row.challanNo ?? NO_CHALLAN_LABEL,
      subtitle: subtitle(row.name, fmtDay(row.date)),
      badge: row.challanNo ? "Job work" : NO_CHALLAN_LABEL,
      href: `/job-work?task=view:${row.id}`,
    }));
  };

  const searchChallans = async (companyId: string): Promise<SearchHit[]> => {
    const boxes = recordList("$.rows[*].boxNo");
    const challanNo = recordField("$.challanNo");
    const rows = await searchRecords(
      "challan",
      companyId,
      or(
        numberMatches(challanNo, boxes),
        matches(
          challanNo,
          recordField("$.financialYear"),
          recordField("$.partyName"),
          recordField("$.deliveryLocationLabel"),
          recordField("$.typeName"),
          recordField("$.remarks"),
          boxes,
          recordList("$.rows[*].lotNo"),
          recordList("$.rows[*].denier"),
          recordList("$.rows[*].colorLabel"),
        ),
      ),
    );
    return rows.map((row) => ({
      id: row.id,
      category: "challans",
      title: row.challanNo ?? "",
      subtitle: subtitle(row.name, fmtDay(row.date)),
      badge: row.typeName ?? undefined,
      href: `/challans?task=view:${row.id}`,
    }));
  };

  const searchMasters = async (): Promise<SearchHit[]> => {
    const address = (word: string) =>
      exists(
        db
          .select({ id: locations.id })
          .from(locations)
          .where(
            and(
              eq(locations.partyId, parties.id),
              containsWord(word, locations.address),
            ),
          ),
      );
    const lists = [
      {
        kind: "company",
        badge: "Company",
        table: companies,
        match: orPhone(companies.phones, matches(companies.name)),
      },
      {
        kind: "party",
        badge: "Party",
        table: parties,
        match: orPhone(
          parties.mobile,
          and(
            ...words.map((word) =>
              or(
                containsWord(word, parties.name, parties.mobile, parties.gstin),
                address(word),
              ),
            ),
          ),
        ),
      },
      {
        kind: "color",
        badge: "Color",
        table: colors,
        match: matches(colors.name),
      },
      {
        kind: "quality",
        badge: "Denier",
        table: qualities,
        match: matches(qualities.name),
      },
      {
        kind: "tare_item",
        badge: "Tare",
        table: tareItems,
        match: matches(
          tareItems.name,
          sql`concat(coalesce(${tareItems.weightKg}, 0), ' kg')`,
          sql`case when ${tareItems.appliesTo} = 'row' then 'Per row' else 'Per cone' end`,
        ),
      },
    ] as const;
    const found = await Promise.all(
      lists.map(({ table, match }) =>
        db
          .select({ id: table.id, name: table.name })
          .from(table)
          .where(and(isNull(table.deletedAt), match))
          .orderBy(asc(table.name), asc(table.id))
          .limit(MASTER_HITS),
      ),
    );
    // One from each list in turn, so no list crowds out the others.
    return Array.from({ length: MASTER_HITS }, (_, index) =>
      found.flatMap((rows, at): SearchHit[] => {
        const row = rows[index];
        const { kind, badge } = lists[at];
        return row
          ? [
              {
                id: row.id,
                category: "masters",
                title: row.name,
                badge,
                href: `/masters?list=${kind}&task=view:${row.id}`,
              },
            ]
          : [];
      }),
    )
      .flat()
      .slice(0, MASTER_HITS);
  };

  const [orderHits, jobWorkHits, challanHits, masterHits] = await Promise.all([
    company && allowed("orders") ? searchOrders(company) : [],
    company && allowed("job_work") ? searchJobWork(company) : [],
    company && allowed("challans") ? searchChallans(company) : [],
    allowed("masters") ? searchMasters() : [],
  ]);
  return searchResponseSchema.parse({
    orders: orderHits,
    job_work: jobWorkHits,
    challans: challanHits,
    masters: masterHits,
  });
}
