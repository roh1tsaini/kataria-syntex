import { array } from "zod";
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
import {
  SHADE_SYSTEMS,
  colorDisplayName,
  qualityQueryWords,
} from "@kataria-syntex/shared/master-normalize";
import { masterRecipeSchema } from "@kataria-syntex/shared/masters";
import { searchResponseSchema } from "@kataria-syntex/shared/search";
import type {
  SearchHit,
  ServerSearchCategory,
} from "@kataria-syntex/shared/search-core";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import type { WorkRoleAccess } from "@kataria-syntex/shared/work-role-core";
import type { ChallanRecord } from "@kataria-syntex/shared/packing-challan";
import { jobWorkSendRecordSchema } from "@kataria-syntex/shared/packing-challan";
import type { JobWorkSendRecord } from "@kataria-syntex/shared/packing-challan";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import {
  colors,
  companies,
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
type Person = { role: string; workRole: WorkRoleAccess | null };
type Query = { company?: string; q: string; category?: ServerSearchCategory };

/** Box numbers extracted as a JSON array text, read back as plain strings. */
function parseBoxNos(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (value): value is string =>
            typeof value === "string" && Boolean(value),
        )
      : [];
  } catch {
    return [];
  }
}

const CHALLAN_TYPE_LABELS: Record<ChallanRecord["challanType"], string> = {
  delivery: "Delivery",
  return: "Return",
  custom: "Custom",
};

export async function searchWorkspaceData(
  db: Database,
  user: Person | undefined,
  query: Query,
) {
  const pattern = likePattern(query.q);
  const like = (column: SQLWrapper) =>
    sql`LOWER(${column}) LIKE ${pattern} ESCAPE '\\\\'`;
  const wordLike = (column: SQLWrapper, word: string) =>
    sql`LOWER(${column}) LIKE ${likePattern(word)} ESCAPE '\\\\'`;
  const queryWords = query.q.trim().split(/\s+/).filter(Boolean);
  const allowed = (category: ServerSearchCategory) =>
    !query.category || query.category === category;
  const stock = canWork(user, "stock.view");
  const orderNumber = query.q.match(/^(?:ord[\s-]*)?(\d+)$/i)?.[1];
  const compact = query.q.replace(/[\s-]/g, "");
  const sendNumber = sql`CONCAT('ORD-', ${orders.number})`;
  /** A register record's saved field, read out of its JSON document. */
  const recordField = (path: string) =>
    sql`json_unquote(json_extract(${operationRecords.data}, ${path}))`;
  /** Written numbers match with or without their spacing and dashes. */
  const compactLike = (column: SQLWrapper) =>
    compact
      ? sql`LOWER(REPLACE(REPLACE(${column}, '-', ''), ' ', '')) LIKE ${likePattern(compact)} ESCAPE '\\\\'`
      : undefined;
  const text = query.q.toLowerCase();
  const includesQuery = (...values: (string | null | undefined)[]) =>
    values.some((value) => value?.toLowerCase().includes(text));
  const jsonList = (path: string) =>
    sql`cast(json_extract(${operationRecords.data}, ${path}) as char)`;
  const boxNumbers = jsonList("$.boxes[*].boxNo");
  const rowBoxNumbers = jsonList("$.rows[*].boxNo");
  const rowLots = jsonList("$.rows[*].lotNo");
  const rowDeniers = jsonList("$.rows[*].denier");
  const rowColors = jsonList("$.rows[*].colorLabel");
  const [
    orderHits,
    packingHits,
    jobWorkHits,
    challanHits,
    recipeHits,
    masterHits,
  ] = await Promise.all([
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
                                      wordLike(colors.code, word),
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
    allowed("packing") &&
    query.company &&
    (stock || canWork(user, "packing.manage"))
      ? (async (): Promise<SearchHit[]> => {
          const rows = await db
            .select({
              id: operationRecords.id,
              date: operationRecords.date,
              // Only the hit title, subtitle, and badge fields travel, so
              // extract them instead of parsing the whole packing record.
              lotNo: sql<
                string | null
              >`json_unquote(json_extract(${operationRecords.data}, '$.lotNo'))`,
              denier: sql<
                string | null
              >`json_unquote(json_extract(${operationRecords.data}, '$.denier'))`,
              colorLabel: sql<
                string | null
              >`json_unquote(json_extract(${operationRecords.data}, '$.colorLabel'))`,
              rejectBoxes: sql<
                number | null
              >`cast(json_extract(${operationRecords.data}, '$.rejectBoxes') as signed)`,
              totalBoxes: sql<
                number | null
              >`cast(json_extract(${operationRecords.data}, '$.totalBoxes') as signed)`,
              boxNos: sql<
                string | null
              >`cast(json_extract(${operationRecords.data}, '$.boxes[*].boxNo') as char)`,
            })
            .from(operationRecords)
            .where(
              and(
                eq(operationRecords.kind, "packing"),
                eq(operationRecords.companyId, query.company ?? ""),
                isNull(operationRecords.deletedAt),
                or(
                  like(recordField("$.lotNo")),
                  like(recordField("$.colorLabel")),
                  like(recordField("$.denier")),
                  like(recordField("$.customerName")),
                  like(recordField("$.financialYear")),
                  like(recordField("$.remarks")),
                  like(boxNumbers),
                  compactLike(boxNumbers),
                ),
              ),
            )
            .orderBy(desc(operationRecords.date), desc(operationRecords.id))
            .limit(6);
          return rows.map((row) => {
            const boxes = parseBoxNos(row.boxNos);
            const firstBox = boxes[0] ?? "";
            const lastBox = boxes[boxes.length - 1] ?? firstBox;
            const boxSpan =
              firstBox === lastBox ? firstBox : `${firstBox}\u2013${lastBox}`;
            const rejectBoxes = row.rejectBoxes ?? 0;
            const totalBoxes = row.totalBoxes ?? 0;
            return {
              id: row.id,
              category: "packing",
              title: row.lotNo || boxSpan || "Packing entry",
              subtitle:
                [
                  row.lotNo && boxSpan ? boxSpan : null,
                  row.denier || row.colorLabel || null,
                  fmtDay(row.date),
                ]
                  .filter(Boolean)
                  .join(" \u00b7 ") || undefined,
              badge:
                rejectBoxes > 0
                  ? `${rejectBoxes} ${rejectBoxes === 1 ? "reject" : "rejects"}`
                  : `${totalBoxes} ${totalBoxes === 1 ? "box" : "boxes"}`,
              href: `/packing?task=view:${row.id}`,
            };
          });
        })()
      : [],
    allowed("job_work") &&
    query.company &&
    (stock || canWork(user, "job_work.manage"))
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
                  like(recordField("$.sendNo")),
                  compactLike(recordField("$.sendNo")),
                  like(recordField("$.receiveNo")),
                  compactLike(recordField("$.receiveNo")),
                  like(recordField("$.workerChallanNo")),
                  like(recordField("$.jobWorkerName")),
                  like(recordField("$.orderNo")),
                  like(recordField("$.financialYear")),
                  like(recordField("$.remarks")),
                  like(recordField("$.vehicleNo")),
                  like(rowBoxNumbers),
                  compactLike(rowBoxNumbers),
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
    allowed("challans") &&
    query.company &&
    (stock || canWork(user, "challans.manage"))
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
                  like(recordField("$.challanNo")),
                  compactLike(recordField("$.challanNo")),
                  like(recordField("$.seriesCode")),
                  like(recordField("$.financialYear")),
                  like(recordField("$.partyName")),
                  like(recordField("$.deliveryLocationLabel")),
                  like(recordField("$.consigneeName")),
                  like(recordField("$.consigneeAddress")),
                  like(recordField("$.through")),
                  like(recordField("$.ppRrMrNo")),
                  like(recordField("$.lrNo")),
                  like(recordField("$.broker")),
                  like(recordField("$.buyersOrderNo")),
                  like(recordField("$.invoiceNo")),
                  like(recordField("$.customHeading")),
                  like(recordField("$.vehicleNo")),
                  like(recordField("$.driver")),
                  like(recordField("$.ewayBillNo")),
                  like(recordField("$.remarks")),
                  like(rowBoxNumbers),
                  compactLike(rowBoxNumbers),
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
    allowed("color_recipes") && (stock || canWork(user, "masters.manage"))
      ? (async (): Promise<SearchHit[]> => {
          const rows = await db
            .select({
              id: colors.id,
              name: colors.name,
              code: colors.code,
              recipes: colors.recipes,
              partyName: parties.name,
            })
            .from(colors)
            .leftJoin(parties, eq(parties.id, colors.partyId))
            .where(
              and(
                isNull(colors.deletedAt),
                or(
                  like(colors.name),
                  like(colors.code),
                  like(colors.recipes),
                  like(parties.name),
                ),
              ),
            )
            .orderBy(asc(colors.name), asc(colors.id))
            .limit(8);
          const hits: SearchHit[] = [];
          for (const row of rows) {
            // One unreadable recipe list must not take the search down.
            const recipes = array(masterRecipeSchema).safeParse(
              JSON.parse(row.recipes),
            );
            if (!recipes.success) continue;
            const shadeMatches = includesQuery(
              row.name,
              row.code,
              row.partyName,
            );
            for (const recipe of recipes.data) {
              const recipeMatches = includesQuery(
                recipe.yarnName,
                recipe.yarnType,
                recipe.labDipRef,
                recipe.steps,
                ...recipe.items.map((item) => item.name),
              );
              if (!shadeMatches && !recipeMatches) continue;
              hits.push({
                id: recipe.id,
                category: "color_recipes",
                title: `${row.name} \u00b7 ${recipe.yarnName}`,
                subtitle:
                  [row.code, recipe.yarnType, row.partyName]
                    .filter(Boolean)
                    .join(" \u00b7 ") || undefined,
                badge: `${recipe.items.length} ${
                  recipe.items.length === 1 ? "ingredient" : "ingredients"
                }`,
                href: `/color-recipes?task=color:${row.id}:${recipe.id}`,
              });
              if (hits.length >= 8) return hits;
            }
          }
          return hits;
        })()
      : [],
    allowed("masters") && (stock || canWork(user, "masters.manage"))
      ? (async (): Promise<SearchHit[]> => {
          const wordLike = (column: SQLWrapper, word: string) =>
            sql`LOWER(${column}) LIKE ${likePattern(word)} ESCAPE '\\\\'`;
          const words = query.q.trim().split(/\s+/).filter(Boolean);
          const colorMatch = words.length
            ? and(
                ...words.map((word) =>
                  or(
                    wordLike(colors.name, word),
                    wordLike(colors.code, word),
                    wordLike(colors.aliases, word),
                  ),
                ),
              )
            : like(colors.name);
          const qualityMatch = words.length
            ? and(
                ...words.map((word) =>
                  or(
                    ...qualityQueryWords(word).flatMap((spelling) => [
                      wordLike(qualities.name, spelling),
                      wordLike(qualities.aliases, spelling),
                      wordLike(qualities.hsnCode, spelling),
                      wordLike(qualities.tubeColor, spelling),
                    ]),
                  ),
                ),
              )
            : like(qualities.name);
          const companyMatch = words.length
            ? and(...words.map((word) => wordLike(companies.name, word)))
            : like(companies.name);
          const partyMatch = words.length
            ? and(
                ...words.map((word) =>
                  or(
                    wordLike(parties.name, word),
                    wordLike(parties.shortCode, word),
                    wordLike(parties.city, word),
                    wordLike(parties.state, word),
                    wordLike(parties.bookingStation, word),
                  ),
                ),
              )
            : like(parties.name);
          const tareMatch = words.length
            ? and(
                ...words.map((word) =>
                  or(
                    wordLike(tareItems.name, word),
                    wordLike(tareItems.type, word),
                    wordLike(tareItems.material, word),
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
              .select({
                id: colors.id,
                name: colors.name,
                code: colors.code,
                shadeSystem: colors.shadeSystem,
              })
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
              const title =
                "code" in r
                  ? colorDisplayName({
                      name: r.name,
                      code: r.code ?? "",
                      shadeSystem:
                        SHADE_SYSTEMS.find((s) => s === r.shadeSystem) ?? null,
                    })
                  : r.name;
              return [
                {
                  id: r.id,
                  category: "masters" as const,
                  title,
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
    packing: packingHits,
    job_work: jobWorkHits,
    challans: challanHits,
    color_recipes: recipeHits,
    masters: masterHits,
  });
}
