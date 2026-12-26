import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  or,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { fmtDay } from "@kataria-syntex/shared/format";
import { searchResponseSchema } from "@kataria-syntex/shared/search";
import type {
  SearchHit,
  ServerSearchCategory,
} from "@kataria-syntex/shared/search-core";
import type { ChallanRecord } from "@kataria-syntex/shared/challan";
import { jobWorkSendRecordSchema } from "@kataria-syntex/shared/challan";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import {
  colors,
  companies,
  locations,
  operationRecords,
  parties,
  qualities,
  tareItems,
} from "../db/schema";
import { orders, orderLines } from "../db/orders";
import type { Database } from "../lib/db";
import { hydrateJobWorkSends } from "./job-work";

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

const orderStatusLabel = (status: string): string =>
  ORDER_STATUS_LABELS[status as OrderStatus] ?? status;

const likePattern = (q: string) =>
  `%${q.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
const asciiOnly = (value: string) =>
  [...value].every((character) => character.charCodeAt(0) < 128);
type Query = { company?: string; q: string; category?: ServerSearchCategory };

const CHALLAN_TYPE_LABELS: Record<ChallanRecord["challanType"], string> = {
  delivery: "Delivery",
  custom: "Custom",
};

export async function searchWorkspaceData(db: Database, query: Query) {
  const pattern = likePattern(query.q);
  const like = (column: SQLWrapper) =>
    asciiOnly(query.q)
      ? sql`${column} ILIKE ${pattern} ESCAPE '\\\\'`
      : sql`LOWER(${column}) LIKE ${pattern} ESCAPE '\\\\'`;
  const wordLike = (column: SQLWrapper, word: string) =>
    asciiOnly(word)
      ? sql`${column} ILIKE ${likePattern(word)} ESCAPE '\\\\'`
      : sql`LOWER(${column}) LIKE ${likePattern(word)} ESCAPE '\\\\'`;
  const queryWords = query.q.trim().split(/\s+/).filter(Boolean);
  const allowed = (category: ServerSearchCategory) =>
    !query.category || query.category === category;
  const orderNumber = query.q.match(/^(?:ord[\s-]*)?(\d+)$/i)?.[1];
  const compact = query.q.replace(/[\s-]/g, "");
  const sendNumber = sql`CONCAT('ORD-', ${orders.number})`;
  /** A register record's saved field, read out of its JSON document. */
  const recordField = (path: string) =>
    sql`json_unquote(json_extract(${operationRecords.data}, ${path}))`;
  /** Written numbers match with or without their spacing and dashes. */
  const compactOrLike = (column: SQLWrapper) => {
    if (!compact) return like(column);
    const compactPattern = likePattern(compact);
    return asciiOnly(compact)
      ? sql`REPLACE(REPLACE(${column}, '-', ''), ' ', '') ILIKE ${compactPattern} ESCAPE '\\\\'`
      : sql`LOWER(REPLACE(REPLACE(${column}, '-', ''), ' ', '')) LIKE ${compactPattern} ESCAPE '\\\\'`;
  };
  const jsonList = (path: string) =>
    sql`cast(json_extract(${operationRecords.data}, ${path}) as char)`;
  const rowBoxNumbers = jsonList("$.rows[*].boxNo");
  const rowLots = jsonList("$.rows[*].lotNo");
  const rowDeniers = jsonList("$.rows[*].denier");
  const rowColors = jsonList("$.rows[*].colorLabel");
  const [orderHits, jobWorkHits, challanHits, masterHits] = await Promise.all([
    allowed("orders") && query.company
      ? (async (): Promise<SearchHit[]> => {
          const rows = await db
            .select({
              id: orders.id,
              number: orders.number,
              name: parties.name,
              date: orders.date,
              status: orders.status,
            })
            .from(orders)
            .leftJoin(parties, eq(parties.id, orders.partyId))
            .where(
              and(
                eq(orders.companyId, query.company ?? ""),
                isNull(orders.deletedAt),
                or(
                  orderNumber
                    ? eq(orders.number, Number(orderNumber))
                    : undefined,
                  queryWords.length
                    ? and(
                        ...queryWords.map((word) =>
                          or(
                            wordLike(sendNumber, word),
                            wordLike(parties.name, word),
                            wordLike(orders.notes, word),
                            exists(
                              db
                                .select({ id: orderLines.id })
                                .from(orderLines)
                                .leftJoin(
                                  colors,
                                  eq(colors.id, orderLines.colorId),
                                )
                                .where(
                                  and(
                                    eq(orderLines.orderId, orders.id),
                                    or(
                                      wordLike(orderLines.denier, word),
                                      wordLike(colors.name, word),
                                    ),
                                  ),
                                ),
                            ),
                          ),
                        ),
                      )
                    : like(sendNumber),
                ),
              ),
            )
            .orderBy(desc(orders.date), desc(orders.id))
            .limit(6);
          return rows.map((r) => ({
            id: r.id,
            category: "orders",
            title: `ORD-${r.number}`,
            subtitle:
              [r.name, fmtDay(r.date)].filter(Boolean).join(" · ") || undefined,
            badge: orderStatusLabel(r.status),
            href: `/orders?task=detail:${r.id}`,
          }));
        })()
      : [],
    allowed("job_work") && query.company
      ? (async (): Promise<SearchHit[]> => {
          const rows = await db
            .select({
              id: operationRecords.id,
              kind: operationRecords.kind,
              date: operationRecords.date,
              data: operationRecords.data,
              // Only the hit title and subtitle fields travel as scalars;
              // the send badge needs the full record to derive pending status.
              sendNo: sql<
                string | null
              >`json_unquote(json_extract(${operationRecords.data}, '$.sendNo'))`,
              receiveNo: sql<
                string | null
              >`json_unquote(json_extract(${operationRecords.data}, '$.receiveNo'))`,
              jobWorkerName: sql<
                string | null
              >`json_unquote(json_extract(${operationRecords.data}, '$.jobWorkerName'))`,
              orderNo: sql<
                string | null
              >`json_unquote(json_extract(${operationRecords.data}, '$.orderNo'))`,
            })
            .from(operationRecords)
            .where(
              and(
                inArray(operationRecords.kind, [
                  "job_work_send",
                  "job_work_receive",
                ]),
                eq(operationRecords.companyId, query.company ?? ""),
                isNull(operationRecords.deletedAt),
                or(
                  compactOrLike(recordField("$.sendNo")),
                  compactOrLike(recordField("$.receiveNo")),
                  like(recordField("$.workerChallanNo")),
                  like(recordField("$.jobWorkerName")),
                  like(recordField("$.orderNo")),
                  like(recordField("$.financialYear")),
                  like(recordField("$.remarks")),
                  compactOrLike(rowBoxNumbers),
                  like(rowLots),
                  like(rowDeniers),
                  like(rowColors),
                ),
              ),
            )
            .orderBy(desc(operationRecords.date), desc(operationRecords.id))
            .limit(6);
          // Pendings status is derived, never stored; hydrate sends so the
          // badge reads the same split the register and overview use.
          const sendRows = rows.filter((row) => row.kind === "job_work_send");
          const parsedSends = sendRows.flatMap((row) => {
            try {
              const parsed = jobWorkSendRecordSchema.safeParse(
                JSON.parse(row.data),
              );
              return parsed.success ? [parsed.data] : [];
            } catch {
              return [];
            }
          });
          const hydratedSends = await hydrateJobWorkSends(db, parsedSends);
          const statusById = new Map(
            hydratedSends.map((send) => [send.id, send] as const),
          );
          return rows.map((row) => {
            const sent = row.kind === "job_work_send";
            const hydrated = sent ? statusById.get(row.id) : undefined;
            const badge = sent
              ? hydrated?.closedManually
                ? "Closed"
                : hydrated?.pendingStatus === "partial"
                  ? "Partial"
                  : hydrated?.pendingStatus === "completed"
                    ? "Received"
                    : "Pending"
              : "Received";
            return {
              id: row.id,
              category: "job_work",
              title: (sent ? row.sendNo : row.receiveNo) || "Job work entry",
              subtitle:
                [row.jobWorkerName, row.orderNo, fmtDay(row.date)]
                  .filter(Boolean)
                  .join(" \u00b7 ") || undefined,
              badge,
              href: sent
                ? `/job-work?tab=sent&record=${row.id}`
                : `/job-work?tab=received&record=${row.id}`,
            };
          });
        })()
      : [],
    allowed("challans") && query.company
      ? (async (): Promise<SearchHit[]> => {
          const rows = await db
            .select({
              id: operationRecords.id,
              date: operationRecords.date,
              // Only the hit title, subtitle, and badge fields travel, so
              // extract them instead of parsing the whole challan record.
              challanNo: sql<
                string | null
              >`json_unquote(json_extract(${operationRecords.data}, '$.challanNo'))`,
              partyName: sql<
                string | null
              >`json_unquote(json_extract(${operationRecords.data}, '$.partyName'))`,
              challanType: sql<
                string | null
              >`json_unquote(json_extract(${operationRecords.data}, '$.challanType'))`,
              customHeading: sql<
                string | null
              >`json_unquote(json_extract(${operationRecords.data}, '$.customHeading'))`,
            })
            .from(operationRecords)
            .where(
              and(
                eq(operationRecords.kind, "challan"),
                eq(operationRecords.companyId, query.company ?? ""),
                isNull(operationRecords.deletedAt),
                or(
                  compactOrLike(recordField("$.challanNo")),
                  like(recordField("$.seriesCode")),
                  like(recordField("$.financialYear")),
                  like(recordField("$.partyName")),
                  like(recordField("$.deliveryLocationTitle")),
                  like(recordField("$.deliveryLocationLabel")),
                  like(recordField("$.customHeading")),
                  like(recordField("$.remarks")),
                  compactOrLike(rowBoxNumbers),
                  like(rowLots),
                  like(rowDeniers),
                  like(rowColors),
                ),
              ),
            )
            .orderBy(desc(operationRecords.date), desc(operationRecords.id))
            .limit(6);
          return rows.map((row) => {
            return {
              id: row.id,
              category: "challans",
              title: row.challanNo ?? "",
              subtitle:
                [row.partyName, fmtDay(row.date)]
                  .filter(Boolean)
                  .join(" \u00b7 ") || undefined,
              badge:
                row.challanType === "custom"
                  ? row.customHeading || CHALLAN_TYPE_LABELS.custom
                  : row.challanType
                    ? CHALLAN_TYPE_LABELS[
                        row.challanType as ChallanRecord["challanType"]
                      ]
                    : undefined,
              href: `/challans?task=view:${row.id}`,
            };
          });
        })()
      : [],
    allowed("masters")
      ? (async (): Promise<SearchHit[]> => {
          const colorMatch = queryWords.length
            ? and(...queryWords.map((word) => wordLike(colors.name, word)))
            : like(colors.name);
          const qualityMatch = queryWords.length
            ? and(...queryWords.map((word) => wordLike(qualities.name, word)))
            : like(qualities.name);
          const companyMatch = queryWords.length
            ? and(...queryWords.map((word) => wordLike(companies.name, word)))
            : like(companies.name);
          const partyMatch = queryWords.length
            ? and(
                ...queryWords.map((word) =>
                  or(
                    wordLike(parties.name, word),
                    wordLike(parties.mobile, word),
                    wordLike(parties.gstin, word),
                    exists(
                      db
                        .select({ id: locations.id })
                        .from(locations)
                        .where(
                          and(
                            eq(locations.partyId, parties.id),
                            or(
                              wordLike(locations.title, word),
                              wordLike(locations.address, word),
                            ),
                          ),
                        ),
                    ),
                  ),
                ),
              )
            : like(parties.name);
          const tareWeight = sql`concat(coalesce(${tareItems.weightKg}, 0), ' kg')`;
          const tareAppliesTo = sql`case when ${tareItems.appliesTo} = 'row' then 'Per row' else 'Per cone' end`;
          const tareMatch = queryWords.length
            ? and(
                ...queryWords.map((word) =>
                  or(
                    wordLike(tareItems.name, word),
                    wordLike(tareWeight, word),
                    wordLike(tareAppliesTo, word),
                  ),
                ),
              )
            : like(tareItems.name);
          const lists = await Promise.all([
            db
              .select({ id: companies.id, name: companies.name })
              .from(companies)
              .where(and(isNull(companies.deletedAt), companyMatch))
              .orderBy(asc(companies.name), asc(companies.id))
              .limit(8),
            db
              .select({ id: parties.id, name: parties.name })
              .from(parties)
              .where(and(isNull(parties.deletedAt), partyMatch))
              .orderBy(asc(parties.name), asc(parties.id))
              .limit(8),
            db
              .select({ id: colors.id, name: colors.name })
              .from(colors)
              .where(and(isNull(colors.deletedAt), colorMatch))
              .orderBy(asc(colors.name), asc(colors.id))
              .limit(8),
            db
              .select({ id: qualities.id, name: qualities.name })
              .from(qualities)
              .where(and(isNull(qualities.deletedAt), qualityMatch))
              .orderBy(asc(qualities.name), asc(qualities.id))
              .limit(8),
            db
              .select({ id: tareItems.id, name: tareItems.name })
              .from(tareItems)
              .where(and(isNull(tareItems.deletedAt), tareMatch))
              .orderBy(asc(tareItems.name), asc(tareItems.id))
              .limit(8),
          ]);
          const kinds = ["company", "party", "color", "quality", "tare_item"];
          const badges = ["Company", "Party", "Color", "Denier", "Tare"];
          return Array.from({ length: 8 }, (_, index) =>
            lists.flatMap((rows, i) => {
              const r = rows[index];
              if (!r) return [];
              return [
                {
                  id: r.id,
                  category: "masters" as const,
                  title: r.name,
                  badge: badges[i],
                  href: `/masters?list=${kinds[i]}&task=form:${r.id}`,
                },
              ];
            }),
          )
            .flat()
            .slice(0, 8);
        })()
      : [],
  ]);
  return searchResponseSchema.parse({
    orders: orderHits,
    job_work: jobWorkHits,
    challans: challanHits,
    masters: masterHits,
  });
}
