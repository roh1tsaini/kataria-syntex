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
import { alias } from "drizzle-orm/mysql-core";
import {
  canWork,
  fmtDay,
  searchResponseSchema,
  type OrderStatus,
  type SearchHit,
  type ServerSearchCategory,
  type WorkRoleAccess,
} from "@kataria-syntex/shared";
import {
  batches,
  colors,
  companies,
  jobSends,
  parties,
  qualities,
  rawEntries,
  tareItems,
} from "../db/schema";
import { orders, orderLines } from "../db/orders";
import {
  workerArrivals,
  workerReturnOutputs,
  workerReturnSources,
} from "../db/worker-returns";
import type { Db } from "../lib/db";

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
type Person = { role: string; workRole: WorkRoleAccess | null };
type Query = { company?: string; q: string; category?: ServerSearchCategory };

export async function searchWorkspaceData(
  db: Db,
  user: Person | undefined,
  query: Query,
) {
  const pattern = likePattern(query.q);
  const like = (column: SQLWrapper) =>
    sql`LOWER(${column}) LIKE ${pattern} ESCAPE '\\\\'`;
  const allowed = (category: ServerSearchCategory) =>
    !query.category || query.category === category;
  const stock = canWork(user, "stock.view");
  const work =
    stock ||
    canWork(user, "job_work.manage") ||
    canWork(user, "job_work.settle");
  const ownerParty = alias(parties, "owner_party");
  const ownerCompany = alias(companies, "owner_company");
  const orderNumber = query.q.match(/^(?:ord[\s-]*)?(\d+)$/i)?.[1];
  const compact = query.q.replace(/[\s-]/g, "");
  const sendNumber = sql`CONCAT('ORD-', ${orders.number})`;
  const [orderHits, receiptHits, challanHits, arrivalHits, masterHits] =
    await Promise.all([
      allowed("orders") &&
      query.company &&
      (canWork(user, "orders.view") || canWork(user, "orders.manage"))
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
                    like(sendNumber),
                    orderNumber
                      ? eq(orders.number, Number(orderNumber))
                      : undefined,
                    like(parties.name),
                    like(orders.partyReference),
                    like(orders.notes),
                    exists(
                      db
                        .select({ id: orderLines.id })
                        .from(orderLines)
                        .leftJoin(colors, eq(colors.id, orderLines.colorId))
                        .where(
                          and(
                            eq(orderLines.orderId, orders.id),
                            or(
                              like(orderLines.denier),
                              like(colors.name),
                              like(colors.code),
                            ),
                          ),
                        ),
                    ),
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
                [r.name, fmtDay(r.date)].filter(Boolean).join(" · ") ||
                undefined,
              badge: orderStatusLabel(r.status),
              href: `/orders?task=detail:${r.id}`,
            }));
          })()
        : [],
      allowed("receipts") &&
      query.company &&
      (stock || canWork(user, "receipts.manage"))
        ? (async (): Promise<SearchHit[]> => {
            const rows = await db
              .select({
                id: rawEntries.id,
                challan: rawEntries.supplierChallanNo,
                lot: batches.lotNo,
                date: rawEntries.date,
                supplier: parties.name,
              })
              .from(rawEntries)
              .innerJoin(batches, eq(batches.id, rawEntries.batchId))
              .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
              .leftJoin(
                ownerParty,
                and(
                  eq(ownerParty.id, batches.ownerId),
                  eq(batches.ownerType, "party"),
                ),
              )
              .leftJoin(
                ownerCompany,
                and(
                  eq(ownerCompany.id, batches.ownerId),
                  eq(batches.ownerType, "company"),
                ),
              )
              .where(
                and(
                  eq(batches.companyId, query.company ?? ""),
                  isNull(rawEntries.deletedAt),
                  or(
                    like(rawEntries.supplierChallanNo),
                    like(batches.lotNo),
                    like(parties.name),
                    like(ownerParty.name),
                    like(ownerCompany.name),
                    like(batches.denier),
                    like(rawEntries.notes),
                  ),
                ),
              )
              .orderBy(desc(rawEntries.date), desc(rawEntries.id))
              .limit(6);
            return rows.map((r) => ({
              id: r.id,
              category: "receipts",
              title: r.challan || r.lot || "Receipt",
              subtitle:
                [r.supplier, fmtDay(r.date)].filter(Boolean).join(" · ") ||
                undefined,
              href: `/raw-material?task=stock.${r.id}`,
            }));
          })()
        : [],
      allowed("challans") && query.company && work
        ? (async (): Promise<SearchHit[]> => {
            const rows = await db
              .select({
                id: jobSends.id,
                number: jobSends.number,
                name: parties.name,
                date: jobSends.date,
              })
              .from(jobSends)
              .innerJoin(batches, eq(batches.id, jobSends.sourceBatchId))
              .leftJoin(parties, eq(parties.id, jobSends.workerId))
              .leftJoin(
                ownerParty,
                and(
                  eq(ownerParty.id, batches.ownerId),
                  eq(batches.ownerType, "party"),
                ),
              )
              .leftJoin(
                ownerCompany,
                and(
                  eq(ownerCompany.id, batches.ownerId),
                  eq(batches.ownerType, "company"),
                ),
              )
              .where(
                and(
                  eq(jobSends.companyId, query.company ?? ""),
                  or(
                    compact
                      ? sql`LOWER(REPLACE(REPLACE(${jobSends.number}, '-', ''), ' ', '')) LIKE ${likePattern(compact)} ESCAPE '\\\\'`
                      : undefined,
                    like(parties.name),
                    like(batches.lotNo),
                    like(ownerParty.name),
                    like(ownerCompany.name),
                    like(
                      sql`JSON_UNQUOTE(JSON_EXTRACT(${jobSends.data}, '$.remarks'))`,
                    ),
                  ),
                ),
              )
              .orderBy(desc(jobSends.date), desc(jobSends.id))
              .limit(6);
            return rows.map((r) => ({
              id: r.id,
              category: "challans",
              title: r.number,
              subtitle:
                [r.name, fmtDay(r.date)].filter(Boolean).join(" · ") ||
                undefined,
              href: `/send-to-job-worker?task=detail:${r.id}`,
            }));
          })()
        : [],
      allowed("arrivals") && query.company && work
        ? (async (): Promise<SearchHit[]> => {
            const rows = await db
              .select({
                id: workerArrivals.id,
                challan: workerArrivals.challanNo,
                name: parties.name,
                date: workerArrivals.date,
              })
              .from(workerArrivals)
              .leftJoin(parties, eq(parties.id, workerArrivals.workerId))
              .where(
                and(
                  eq(workerArrivals.companyId, query.company ?? ""),
                  or(
                    like(parties.name),
                    like(workerArrivals.challanNo),
                    like(workerArrivals.notes),
                    exists(
                      db
                        .select({ id: workerReturnOutputs.id })
                        .from(workerReturnOutputs)
                        .leftJoin(
                          workerReturnSources,
                          eq(
                            workerReturnSources.outputId,
                            workerReturnOutputs.id,
                          ),
                        )
                        .leftJoin(
                          jobSends,
                          eq(jobSends.id, workerReturnSources.sendId),
                        )
                        .where(
                          and(
                            eq(
                              workerReturnOutputs.arrivalId,
                              workerArrivals.id,
                            ),
                            or(
                              like(workerReturnOutputs.lotNo),
                              like(workerReturnOutputs.denier),
                              like(jobSends.number),
                            ),
                          ),
                        ),
                    ),
                  ),
                ),
              )
              .orderBy(desc(workerArrivals.date), desc(workerArrivals.id))
              .limit(6);
            return rows.map((r) => ({
              id: r.id,
              category: "arrivals",
              title: r.challan || r.name || "Arrival",
              subtitle:
                [r.challan ? r.name : null, fmtDay(r.date)]
                  .filter(Boolean)
                  .join(" · ") || undefined,
              href: `/receive-from-job-worker?task=detail:${r.id}`,
            }));
          })()
        : [],
      allowed("masters") && (stock || canWork(user, "masters.manage"))
        ? (async (): Promise<SearchHit[]> => {
            const lists = await Promise.all([
              db
                .select({ id: companies.id, name: companies.name })
                .from(companies)
                .where(and(isNull(companies.deletedAt), like(companies.name)))
                .orderBy(asc(companies.name), asc(companies.id))
                .limit(8),
              db
                .select({ id: parties.id, name: parties.name })
                .from(parties)
                .where(and(isNull(parties.deletedAt), like(parties.name)))
                .orderBy(asc(parties.name), asc(parties.id))
                .limit(8),
              db
                .select({ id: colors.id, name: colors.name })
                .from(colors)
                .where(
                  and(
                    isNull(colors.deletedAt),
                    or(like(colors.name), like(colors.code)),
                  ),
                )
                .orderBy(asc(colors.name), asc(colors.id))
                .limit(8),
              db
                .select({ id: qualities.id, name: qualities.name })
                .from(qualities)
                .where(and(isNull(qualities.deletedAt), like(qualities.name)))
                .orderBy(asc(qualities.name), asc(qualities.id))
                .limit(8),
              db
                .select({ id: tareItems.id, name: tareItems.name })
                .from(tareItems)
                .where(and(isNull(tareItems.deletedAt), like(tareItems.name)))
                .orderBy(asc(tareItems.name), asc(tareItems.id))
                .limit(8),
            ]);
            const kinds = ["company", "party", "color", "quality", "tare_item"];
            const badges = ["Company", "Party", "Color", "Denier", "Tare"];
            return Array.from({ length: 8 }, (_, index) =>
              lists.flatMap((rows, i) => {
                const r = rows[index];
                return r
                  ? [
                      {
                        id: r.id,
                        category: "masters" as const,
                        title: r.name,
                        badge: badges[i],
                        href: `/masters?list=${kinds[i]}&task=form:${r.id}`,
                      },
                    ]
                  : [];
              }),
            )
              .flat()
              .slice(0, 8);
          })()
        : [],
    ]);
  return searchResponseSchema.parse({
    orders: orderHits,
    receipts: receiptHits,
    challans: challanHits,
    arrivals: arrivalHits,
    masters: masterHits,
  });
}
