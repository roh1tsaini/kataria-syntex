import {
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import type { RecycleItem } from "@kataria-syntex/shared/business";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import {
  financialYearKey,
  financialYearLabel,
} from "@kataria-syntex/shared/print-format";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import {
  CHALLAN_SERIES,
  CHALLAN_SERIES_LABELS,
  operationPermissions,
} from "@kataria-syntex/shared/packing-challan-core";
import {
  challanRecordSchema,
  challanSeriesSchema,
  operationRequestResultSchema,
  packingRecordSchema,
} from "@kataria-syntex/shared/packing-challan";
import type {
  ChallanRecord,
  ChallanSave,
  ChallanSeriesSettingsSave,
  OperationRecords,
  PackingRecord,
  PackingSave,
} from "@kataria-syntex/shared/packing-challan";
import type {
  ChallanRegisterCriteria,
  ChallanSeriesSetting,
  ChallanType,
  OperationCursor,
  OperationKind,
  PackingRegisterCriteria,
} from "@kataria-syntex/shared/packing-challan-core";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import {
  colors,
  companies,
  locations,
  operationRecords,
  operationSequences,
  operationSeriesSettings,
  parties,
  sharedDocumentLinks,
} from "../db/schema";
import type { Database, Db, Transaction } from "../lib/db";
import {
  appendVersion,
  historyCutoff,
  listVersions,
  retainedVersion,
} from "../lib/history";
import {
  containsWord,
  REGISTER_BATCH,
  registerAfter,
  registerOrder,
  registerWords,
} from "../lib/register-read";
import { executeStockOperation } from "../lib/stock-operation";
import { tagPartyByUse } from "./masters";
import { applyOperationStock, lockedPackingBoxes } from "./operation-stock";
import {
  buildChallanRecord,
  buildPackingRecord,
  RegisterError,
  restoreOperationSnapshot,
} from "./operation-register-rules";

export const BOX_SEQUENCE_SCOPE = "packing";

type Row = typeof operationRecords.$inferSelect;
type OperationRecord = PackingRecord | ChallanRecord;

function decode<K extends OperationKind>(
  kind: K,
  row: Pick<Row, "data">,
): OperationRecords[K];
function decode(kind: OperationKind, row: Pick<Row, "data">): OperationRecord {
  const schema = kind === "packing" ? packingRecordSchema : challanRecordSchema;
  return schema.parse(JSON.parse(row.data));
}

function searchWordFor(kind: OperationKind, word: string) {
  if (kind === "packing") {
    return containsWord(
      word,
      operationRecords.date,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.lotNo'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.colorLabel'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.denier'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.customerName'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.financialYear'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.remarks'))`,
      sql`cast(json_extract(${operationRecords.data}, '$.boxes[*].boxNo') as char)`,
    );
  }
  return containsWord(
    word,
    operationRecords.date,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.challanNo'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.financialYear'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.partyName'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.deliveryLocationLabel'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.consigneeName'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.consigneeAddress'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.through'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.ppRrMrNo'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.lrNo'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.vehicleNo'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.driver'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.ewayBillNo'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.broker'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.buyersOrderNo'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.invoiceNo'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.customHeading'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.remarks'))`,
    sql`cast(json_extract(${operationRecords.data}, '$.rows[*].lotNo') as char)`,
    sql`cast(json_extract(${operationRecords.data}, '$.rows[*].boxNo') as char)`,
    sql`cast(json_extract(${operationRecords.data}, '$.rows[*].denier') as char)`,
    sql`cast(json_extract(${operationRecords.data}, '$.rows[*].colorLabel') as char)`,
  );
}

export async function listOperationRecords<K extends OperationKind>(
  db: Database,
  kind: K,
  criteria: K extends "packing"
    ? PackingRegisterCriteria
    : ChallanRegisterCriteria,
  scope: string,
  cursor?: OperationCursor,
) {
  const base = and(
    eq(operationRecords.kind, kind),
    eq(operationRecords.companyId, criteria.company),
    isNull(operationRecords.deletedAt),
  );
  const packingCriteria =
    kind === "packing" ? (criteria as PackingRegisterCriteria) : null;
  const challanCriteria =
    kind === "challan" ? (criteria as ChallanRegisterCriteria) : null;
  const matching = and(
    base,
    criteria.first ? gte(operationRecords.date, criteria.first) : undefined,
    criteria.last ? lte(operationRecords.date, criteria.last) : undefined,
    packingCriteria?.rejectOnly
      ? sql`cast(coalesce(json_extract(${operationRecords.data}, '$.rejectBoxes'), 0) as signed) > 0`
      : undefined,
    challanCriteria?.challanType
      ? sql`json_unquote(json_extract(${operationRecords.data}, '$.challanType')) = ${challanCriteria.challanType}`
      : undefined,
    ...registerWords(criteria.q).map((word) => searchWordFor(kind, word)),
  );
  const netKgExpr = sql<number>`cast(coalesce(json_extract(${operationRecords.data}, '$.totalNetKg'), 0) as double)`;
  const sortField =
    criteria.sort === "netKg"
      ? netKgExpr
      : criteria.sort === "lotNo"
        ? sql<
            string | null
          >`nullif(lower(json_unquote(json_extract(${operationRecords.data}, '$.lotNo'))), '')`
        : criteria.sort === "challanNo"
          ? sql<
              string | null
            >`nullif(lower(json_unquote(json_extract(${operationRecords.data}, '$.challanNo'))), '')`
          : criteria.sort === "partyName"
            ? sql<
                string | null
              >`nullif(lower(json_unquote(json_extract(${operationRecords.data}, '$.partyName'))), '')`
            : operationRecords.date;
  const nullable = criteria.sort !== "date" && criteria.sort !== "netKg";
  const sameDateTie = sql`${operationRecords.id} < ${cursor?.id ?? ""}`;
  const otherDateTie = or(
    sql`${operationRecords.date} < ${cursor?.date ?? ""}`,
    and(
      eq(operationRecords.date, cursor?.date ?? ""),
      sql`${operationRecords.id} < ${cursor?.id ?? ""}`,
    ),
  );
  const cursorPredicate = cursor
    ? registerAfter(
        sortField,
        criteria.direction,
        criteria.sort === "date" ? cursor.date : (cursor.value ?? null),
        criteria.sort === "date" ? sameDateTie : otherDateTie,
        nullable,
      )
    : undefined;

  const [rows, counts] = await Promise.all([
    db
      .select({
        row: operationRecords,
        cursorValue: sql<string | number | null>`${sortField}`,
      })
      .from(operationRecords)
      .where(and(matching, cursorPredicate))
      .orderBy(
        ...registerOrder(sortField, criteria.direction, nullable),
        ...(criteria.sort === "date" ? [] : [desc(operationRecords.date)]),
        desc(operationRecords.id),
      )
      .limit(REGISTER_BATCH + 1),
    kind === "packing"
      ? db
          .select({
            total: count(),
            count: sql<number>`count(case when ${matching} then 1 end)`.mapWith(
              Number,
            ),
            totalBoxes:
              sql<number>`coalesce(sum(case when ${matching} then cast(coalesce(json_extract(${operationRecords.data}, '$.totalBoxes'), 0) as signed) else 0 end), 0)`.mapWith(
                Number,
              ),
            rejectBoxes:
              sql<number>`coalesce(sum(case when ${matching} then cast(coalesce(json_extract(${operationRecords.data}, '$.rejectBoxes'), 0) as signed) else 0 end), 0)`.mapWith(
                Number,
              ),
            totalNetKg:
              sql<number>`round(coalesce(sum(case when ${matching} then ${netKgExpr} else 0 end), 0), 3)`.mapWith(
                Number,
              ),
          })
          .from(operationRecords)
          .where(base)
      : db
          .select({
            total: count(),
            count: sql<number>`count(case when ${matching} then 1 end)`.mapWith(
              Number,
            ),
            totalRows:
              sql<number>`coalesce(sum(case when ${matching} then cast(coalesce(json_extract(${operationRecords.data}, '$.totalRows'), 0) as signed) else 0 end), 0)`.mapWith(
                Number,
              ),
            totalNetKg:
              sql<number>`round(coalesce(sum(case when ${matching} then ${netKgExpr} else 0 end), 0), 3)`.mapWith(
                Number,
              ),
          })
          .from(operationRecords)
          .where(base),
  ]);

  const page = rows.slice(0, REGISTER_BATCH);
  const last = page.at(-1);
  const summary =
    counts[0] ??
    (kind === "packing"
      ? { total: 0, count: 0, totalBoxes: 0, rejectBoxes: 0, totalNetKg: 0 }
      : { total: 0, count: 0, totalRows: 0, totalNetKg: 0 });
  return {
    records: page.map((item) => decode(kind, item.row)),
    summary,
    next:
      last && rows.length > REGISTER_BATCH
        ? {
            scope,
            id: last.row.id,
            date: last.row.date,
            value: last.cursorValue,
          }
        : null,
  };
}

export async function getOperationRecord<K extends OperationKind>(
  db: Db,
  kind: K,
  company: string,
  id: string,
) {
  const [row] = await db
    .select()
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.id, id),
        eq(operationRecords.kind, kind),
        eq(operationRecords.companyId, company),
        isNull(operationRecords.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new RegisterError("not_found", 404);
  return decode(kind, row);
}

export async function getOperationRecordDetail<K extends OperationKind>(
  db: Database,
  kind: K,
  company: string,
  id: string,
) {
  const record = await getOperationRecord(db, kind, company, id);
  const lockedBoxIds =
    kind === "packing"
      ? await lockedPackingBoxes(db, record as PackingRecord)
      : undefined;
  return { record, ...(lockedBoxIds !== undefined ? { lockedBoxIds } : {}) };
}

export async function operationHistory(
  db: Db,
  kind: OperationKind,
  company: string,
  id: string,
) {
  await getOperationRecord(db, kind, company, id);
  return (await listVersions(db, kind, id)).map((row) => ({
    version: row.version,
    kind: row.kind,
    at: row.at,
    byName: row.byName ?? "System",
    before:
      row.beforeData === null
        ? undefined
        : row.beforeData === "null"
          ? null
          : (JSON.parse(row.beforeData) as unknown),
    data: JSON.parse(row.data) as unknown,
  }));
}

function todayIstIso(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

function financialYearDateBounds(iso: string): { first: string; last: string } {
  const key = financialYearKey(iso) || financialYearKey(todayIstIso());
  const start = Number(key.slice(0, 4));
  return { first: `${start}-04-01`, last: `${start + 1}-03-31` };
}

async function seriesResetEnabled(
  db: Db,
  company: string,
  series: string,
  lock = false,
): Promise<boolean> {
  const query = db
    .select({ reset: operationSeriesSettings.resetOnFinancialYear })
    .from(operationSeriesSettings)
    .where(
      and(
        eq(operationSeriesSettings.companyId, company),
        eq(operationSeriesSettings.series, series),
      ),
    )
    .limit(1);
  const [row] = await (lock ? query.for("update") : query);
  return Boolean(row?.reset);
}

async function nextSequenceForSeries(
  db: Db,
  company: string,
  series: string,
  resetOnFinancialYear: boolean,
  date: string,
  lock = false,
): Promise<number> {
  const fyBucket = resetOnFinancialYear ? financialYearKey(date) : "";
  const counter = db
    .select({ next: operationSequences.nextNumber })
    .from(operationSequences)
    .where(
      and(
        eq(operationSequences.scope, company),
        eq(operationSequences.series, series),
        eq(operationSequences.financialYear, fyBucket),
      ),
    )
    .limit(1);
  const [row] = await (lock ? counter.for("update") : counter);
  if (row) return row.next;
  if (!resetOnFinancialYear) return 1;
  const { first, last } = financialYearDateBounds(date);
  const issuedYear = sql<
    string | null
  >`json_unquote(json_extract(${operationRecords.data}, '$.financialYear'))`;
  const issued = db
    .select({ data: operationRecords.data })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.kind, "challan"),
        eq(operationRecords.companyId, company),
        or(
          eq(issuedYear, financialYearLabel(date)),
          and(
            or(isNull(issuedYear), eq(issuedYear, "")),
            gte(operationRecords.date, first),
            lte(operationRecords.date, last),
          ),
        ),
        sql`json_unquote(json_extract(${operationRecords.data}, '$.seriesCode')) = ${series}`,
      ),
    );
  const existing = await (lock ? issued.for("update") : issued);
  let maxSeq = 0;
  const prefix = `${series}-`;
  for (const item of existing) {
    const parsed = challanRecordSchema.parse(JSON.parse(item.data));
    if (parsed.seriesCode !== series || !parsed.challanNo.startsWith(prefix)) {
      continue;
    }
    const n = Number(parsed.challanNo.slice(prefix.length));
    if (Number.isSafeInteger(n) && n > maxSeq) maxSeq = n;
  }
  return maxSeq + 1;
}

export async function nextOperationNumber(
  db: Db,
  company: string,
  series: string,
  date = todayIstIso(),
) {
  const reset = await seriesResetEnabled(db, company, series);
  const next = await nextSequenceForSeries(db, company, series, reset, date);
  return `${series}-${next}`;
}

export async function listChallanSeriesSettings(
  db: Db,
  company: string,
  date = todayIstIso(),
): Promise<ChallanSeriesSetting[]> {
  const settingRows = await db
    .select()
    .from(operationSeriesSettings)
    .where(eq(operationSeriesSettings.companyId, company));
  const recordRows = await db
    .select({ data: operationRecords.data })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.kind, "challan"),
        eq(operationRecords.companyId, company),
      ),
    );
  const sequenceRows = await db
    .select()
    .from(operationSequences)
    .where(eq(operationSequences.scope, company));

  const resets = new Map(
    settingRows.map((row) => [row.series, Boolean(row.resetOnFinancialYear)]),
  );
  const meta = new Map<string, { challanType: ChallanType; label: string }>([
    [
      CHALLAN_SERIES.delivery,
      { challanType: "delivery", label: CHALLAN_SERIES_LABELS.delivery },
    ],
    [
      CHALLAN_SERIES.job_send,
      { challanType: "job_send", label: CHALLAN_SERIES_LABELS.job_send },
    ],
    [
      CHALLAN_SERIES.return,
      { challanType: "return", label: CHALLAN_SERIES_LABELS.return },
    ],
    [
      CHALLAN_SERIES.custom,
      { challanType: "custom", label: CHALLAN_SERIES_LABELS.custom },
    ],
  ]);

  const issuedRecords = recordRows.map(({ data }) =>
    challanRecordSchema.parse(JSON.parse(data)),
  );
  for (const parsed of issuedRecords) {
    if (!meta.has(parsed.seriesCode)) {
      meta.set(parsed.seriesCode, {
        challanType: parsed.challanType,
        label: parsed.customHeading || parsed.seriesCode,
      });
    }
  }
  for (const row of settingRows) {
    if (
      !meta.has(row.series) &&
      challanSeriesSchema.safeParse(row.series).success
    ) {
      meta.set(row.series, { challanType: "custom", label: row.series });
    }
  }
  for (const row of sequenceRows) {
    if (
      row.series !== "JW1" &&
      row.series !== "BOX" &&
      !meta.has(row.series) &&
      challanSeriesSchema.safeParse(row.series).success
    ) {
      meta.set(row.series, { challanType: "custom", label: row.series });
    }
  }

  const financialYear = financialYearLabel(date);
  const year = financialYearKey(date);
  const nextBySeries = new Map(
    sequenceRows
      .filter(
        (row) => row.financialYear === (resets.get(row.series) ? year : ""),
      )
      .map((row) => [row.series, row.nextNumber]),
  );
  const issuedNext = new Map<string, number>();
  for (const record of issuedRecords) {
    const prefix = `${record.seriesCode}-`;
    if (
      !resets.get(record.seriesCode) ||
      nextBySeries.has(record.seriesCode) ||
      (record.financialYear || financialYearLabel(record.date)) !==
        financialYear ||
      !record.challanNo.startsWith(prefix)
    )
      continue;
    const number = Number(record.challanNo.slice(prefix.length));
    if (Number.isSafeInteger(number)) {
      issuedNext.set(
        record.seriesCode,
        Math.max(issuedNext.get(record.seriesCode) ?? 1, number + 1),
      );
    }
  }
  const results: ChallanSeriesSetting[] = [];
  for (const [series, info] of meta) {
    const resetOnFinancialYear = resets.get(series) ?? false;
    const next = nextBySeries.get(series) ?? issuedNext.get(series) ?? 1;
    results.push({
      series,
      challanType: info.challanType,
      label: info.label,
      resetOnFinancialYear,
      financialYear,
      nextNumber: `${series}-${next}`,
    });
  }
  return results;
}

export function saveChallanSeriesSettings(
  db: Database,
  auth: AuthContext,
  input: ChallanSeriesSettingsSave,
): Promise<ChallanSeriesSetting[]> {
  return businessTransaction(db, auth, "challans.manage", async (tx) => {
    await lockOperationCompany(tx, input.companyId);
    const now = new Date().toISOString();
    if (input.settings.length) {
      await tx
        .insert(operationSeriesSettings)
        .values(
          input.settings.map((item) => ({
            companyId: input.companyId,
            series: item.series,
            resetOnFinancialYear: item.resetOnFinancialYear ? 1 : 0,
            updatedAt: now,
          })),
        )
        .onDuplicateKeyUpdate({
          set: {
            resetOnFinancialYear: sql`values(${sql.identifier(operationSeriesSettings.resetOnFinancialYear.name)})`,
            updatedAt: now,
          },
        });
    }
    return listChallanSeriesSettings(tx, input.companyId);
  });
}

async function allocate(
  tx: Transaction,
  scope: string,
  series: string,
  count: number,
  financialYear = "",
  initialNext = 1,
) {
  await tx
    .insert(operationSequences)
    .values({ scope, series, financialYear, nextNumber: initialNext })
    .onDuplicateKeyUpdate({ set: { scope } });
  const predicate = and(
    eq(operationSequences.scope, scope),
    eq(operationSequences.series, series),
    eq(operationSequences.financialYear, financialYear),
  );
  const [row] = await tx
    .select({ next: operationSequences.nextNumber })
    .from(operationSequences)
    .where(predicate)
    .for("update");
  if (!row || row.next + count > 2_147_483_647) {
    throw new RegisterError("operation_number_unavailable");
  }
  await tx
    .update(operationSequences)
    .set({ nextNumber: row.next + count })
    .where(predicate);
  return row.next;
}

/** Both counters retain issued numbers when the firm switches numbering modes. */
async function rememberChallanNumber(
  tx: Transaction,
  scope: string,
  series: string,
  financialYear: string,
  number: number,
) {
  const nextNumber = number + 1;
  await tx
    .insert(operationSequences)
    .values({ scope, series, financialYear, nextNumber })
    .onDuplicateKeyUpdate({
      set: {
        nextNumber: sql`greatest(${operationSequences.nextNumber}, ${nextNumber})`,
      },
    });
}

async function validateColorsExist(
  tx: Transaction,
  colorIds: readonly string[],
) {
  const unique = [...new Set(colorIds)];
  if (!unique.length) return;
  const rows = await tx
    .select({ id: colors.id })
    .from(colors)
    .where(and(inArray(colors.id, unique), isNull(colors.deletedAt)))
    .orderBy(colors.id)
    .for("update");
  if (rows.length !== unique.length) {
    throw new RegisterError("invalid_request", 400);
  }
}

async function validatePackingReferences(
  tx: Transaction,
  fields: PackingSave["fields"],
  userId: string,
  tagUse: boolean,
) {
  if (fields.colorId) {
    await validateColorsExist(tx, [fields.colorId]);
  }
  let customerName = "";
  if (fields.customerId) {
    const [customer] = await tx
      .select({ name: parties.name })
      .from(parties)
      .where(and(eq(parties.id, fields.customerId), isNull(parties.deletedAt)))
      .limit(1)
      .for("update");
    if (!customer) throw new RegisterError("invalid_request", 400);
    customerName = customer.name;
    if (tagUse) {
      await tagPartyByUse(tx, fields.customerId, "customer", userId);
    }
  }
  return { customerName };
}

async function validateChallanReferences(
  tx: Transaction,
  fields: ChallanSave["fields"],
  userId: string,
  tagUse: boolean,
) {
  const [party] = await tx
    .select({ name: parties.name })
    .from(parties)
    .where(and(eq(parties.id, fields.partyId), isNull(parties.deletedAt)))
    .limit(1)
    .for("update");
  if (!party) throw new RegisterError("invalid_request", 400);
  let deliveryLocationLabel = "";
  if (fields.deliveryLocationId) {
    const [location] = await tx
      .select({ id: locations.id, name: locations.name })
      .from(locations)
      .where(
        and(
          eq(locations.id, fields.deliveryLocationId),
          eq(locations.partyId, fields.partyId),
        ),
      )
      .limit(1)
      .for("update");
    if (!location) throw new RegisterError("invalid_request", 400);
    deliveryLocationLabel = location.name;
  }

  let consigneeName = fields.consigneeName;
  let consigneeAddress = fields.consigneeAddress;
  if (fields.consigneePartyId) {
    const [consignee] = await tx
      .select({ name: parties.name, address: parties.address })
      .from(parties)
      .where(
        and(eq(parties.id, fields.consigneePartyId), isNull(parties.deletedAt)),
      )
      .limit(1)
      .for("update");
    if (!consignee) throw new RegisterError("invalid_request", 400);
    consigneeName = consignee.name;
    if (!consigneeAddress.trim()) {
      const [defaultLocation] = await tx
        .select({ address: locations.address })
        .from(locations)
        .where(eq(locations.partyId, fields.consigneePartyId))
        .orderBy(desc(locations.isDefault))
        .limit(1)
        .for("update");
      consigneeAddress = defaultLocation?.address || consignee.address || "";
    }
    if (tagUse && fields.challanType === "delivery") {
      await tagPartyByUse(tx, fields.consigneePartyId, "customer", userId);
    }
  }

  let through = fields.through;
  if (fields.throughPartyId) {
    const [transporter] = await tx
      .select({ name: parties.name })
      .from(parties)
      .where(
        and(eq(parties.id, fields.throughPartyId), isNull(parties.deletedAt)),
      )
      .limit(1)
      .for("update");
    if (!transporter) throw new RegisterError("invalid_request", 400);
    through = transporter.name;
    if (tagUse) {
      await tagPartyByUse(tx, fields.throughPartyId, "transporter", userId);
    }
  }

  let broker = fields.broker;
  if (fields.brokerId) {
    const [brokerRow] = await tx
      .select({ name: parties.name })
      .from(parties)
      .where(and(eq(parties.id, fields.brokerId), isNull(parties.deletedAt)))
      .limit(1)
      .for("update");
    if (!brokerRow) throw new RegisterError("invalid_request", 400);
    broker = brokerRow.name;
    if (tagUse) {
      await tagPartyByUse(tx, fields.brokerId, "broker", userId);
    }
  }

  const colorIds = fields.rows.flatMap((row) =>
    row.colorId ? [row.colorId] : [],
  );
  await validateColorsExist(tx, colorIds);
  if (tagUse && fields.challanType === "delivery") {
    await tagPartyByUse(tx, fields.partyId, "customer", userId);
  }
  return {
    partyName: party.name,
    deliveryLocationLabel,
    consigneeName,
    consigneeAddress,
    through,
    broker,
  };
}

type Save =
  | { kind: "packing"; input: PackingSave }
  | { kind: "challan"; input: ChallanSave };

async function lockOperationCompany(tx: Transaction, company: string) {
  const [knownCompany] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, company), isNull(companies.deletedAt)))
    .limit(1)
    .for("update");
  if (!knownCompany) throw new RegisterError("not_found", 404);
}

export function saveOperationRecord(
  db: Database,
  auth: AuthContext,
  save: Save,
  id: string | null,
  operation: StockOperationReference,
) {
  const { kind, input } = save;
  return businessTransaction(db, auth, operationPermissions[kind], (tx) =>
    executeStockOperation(
      tx,
      {
        ...operation,
        userId: auth.userId,
        scope: `${kind}.save`,
        payload: { id, input },
      },
      operationRequestResultSchema,
      async () => {
        if ((id === null) !== (input.revision === null)) {
          throw new RegisterError("invalid_request", 400);
        }
        const company = input.fields.companyId;
        await lockOperationCompany(tx, company);
        const current = id ? await lockRecord(tx, kind, id, company) : null;
        const previous = current ? decode(kind, current) : null;
        if (current?.deletedAt) throw new RegisterError("not_found", 404);
        if (previous && previous.revision !== input.revision) {
          throw new RegisterError("operation_revision_changed");
        }
        const recordId = id ?? crypto.randomUUID();
        const now = new Date().toISOString();
        let record: OperationRecord;
        if (save.kind === "packing") {
          const { customerName } = await validatePackingReferences(
            tx,
            save.input.fields,
            auth.userId,
            true,
          );
          record = await buildPackingRecord(
            {
              ...save.input,
              fields: {
                ...save.input.fields,
                customerName,
              },
            },
            previous && "boxes" in previous ? previous : null,
            recordId,
            now,
            (boxCount) => allocate(tx, BOX_SEQUENCE_SCOPE, "BOX", boxCount),
          );
        } else {
          const old = previous && "challanNo" in previous ? previous : null;
          const fields = save.input.fields;
          const resolved = await validateChallanReferences(
            tx,
            fields,
            auth.userId,
            true,
          );
          let number = old?.challanNo;
          if (!number) {
            const reset = await seriesResetEnabled(
              tx,
              company,
              fields.seriesCode,
              true,
            );
            const year = financialYearKey(fields.date);
            const fyBucket = reset ? year : "";
            const initialNext = reset
              ? await nextSequenceForSeries(
                  tx,
                  company,
                  fields.seriesCode,
                  true,
                  fields.date,
                  true,
                )
              : 1;
            const assigned = await allocate(
              tx,
              company,
              fields.seriesCode,
              1,
              fyBucket,
              initialNext,
            );
            await rememberChallanNumber(
              tx,
              company,
              fields.seriesCode,
              reset ? "" : year,
              assigned,
            );
            number = `${fields.seriesCode}-${assigned}`;
          }
          record = buildChallanRecord(
            {
              ...save.input,
              fields: {
                ...fields,
                ...resolved,
              },
            },
            old,
            recordId,
            now,
            number,
          );
        }
        await applyOperationStock(tx, previous, record, now);
        const values = {
          date: record.date,
          data: JSON.stringify(record),
          updatedAt: now,
        };
        if (id) {
          await tx
            .update(operationRecords)
            .set(values)
            .where(eq(operationRecords.id, id));
        } else {
          await tx
            .insert(operationRecords)
            .values({ ...values, id: recordId, companyId: company, kind });
        }
        await appendVersion(tx, {
          entity: kind,
          recordId,
          kind: previous ? "edit" : "create",
          before: previous,
          data: record,
          userId: auth.userId,
        });
        return { id: recordId };
      },
    ),
  );
}

async function lockRecord(
  tx: Transaction,
  kind: OperationKind,
  id: string,
  company: string,
) {
  const [row] = await tx
    .select()
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.id, id),
        eq(operationRecords.kind, kind),
        eq(operationRecords.companyId, company),
      ),
    )
    .limit(1)
    .for("update");
  if (!row) throw new RegisterError("not_found", 404);
  return row;
}

export function changeOperationDeletion(
  db: Database,
  auth: AuthContext,
  kind: OperationKind,
  id: string,
  edit: { revision: number; company: string } | null,
) {
  return businessTransaction(
    db,
    auth,
    edit
      ? operationPermissions[kind]
      : [operationPermissions[kind], "history.restore"],
    async (tx) => {
      let company = edit?.company;
      if (company === undefined) {
        // The recycle-bin path only supplies the ID. Company is immutable.
        const [entry] = await tx
          .select({ company: operationRecords.companyId })
          .from(operationRecords)
          .where(
            and(eq(operationRecords.id, id), eq(operationRecords.kind, kind)),
          )
          .limit(1);
        if (!entry?.company) throw new RegisterError("not_found", 404);
        company = entry.company;
      }
      await lockOperationCompany(tx, company);
      const row = await lockRecord(tx, kind, id, company);
      const previous = decode(kind, row);
      if (
        edit
          ? Boolean(row.deletedAt)
          : !row.deletedAt || row.deletedAt <= historyCutoff()
      ) {
        throw new RegisterError("not_found", 404);
      }
      if (edit && previous.revision !== edit.revision) {
        throw new RegisterError("operation_revision_changed");
      }
      const now = new Date().toISOString();
      const record = {
        ...previous,
        revision: previous.revision + 1,
        updatedAt: now,
      };
      await applyOperationStock(
        tx,
        edit ? previous : null,
        edit ? null : record,
        now,
      );
      await tx
        .update(operationRecords)
        .set({
          deletedAt: edit ? now : null,
          updatedAt: now,
          data: JSON.stringify(record),
        })
        .where(eq(operationRecords.id, id));
      if (edit && kind === "challan") {
        // Binning a challan turns off the bearer link it printed, in the same
        // transaction: a restore from the Recycle bin must never revive a code
        // that already left the office, and staff cannot revoke a binned one.
        await tx
          .update(sharedDocumentLinks)
          .set({ revokedAt: now, revokedBy: auth.userId })
          .where(
            and(
              eq(sharedDocumentLinks.challanId, id),
              isNull(sharedDocumentLinks.revokedAt),
            ),
          );
      }
      await appendVersion(tx, {
        entity: kind,
        recordId: id,
        kind: edit ? "delete" : "restore",
        before: edit ? previous : null,
        data: record,
        userId: auth.userId,
      });
    },
  );
}

export function restoreOperationVersion(
  db: Database,
  auth: AuthContext,
  kind: OperationKind,
  company: string,
  id: string,
  version: number,
) {
  return businessTransaction(
    db,
    auth,
    [operationPermissions[kind], "history.restore"],
    async (tx) => {
      await lockOperationCompany(tx, company);
      const row = await lockRecord(tx, kind, id, company);
      if (row.deletedAt) throw new RegisterError("not_found", 404);
      const previous = decode(kind, row);
      const savedVersion = await retainedVersion(tx, kind, id, version);
      if (!savedVersion) throw new RegisterError("not_found", 404);
      const now = new Date().toISOString();
      let restored = restoreOperationSnapshot(
        kind,
        previous,
        savedVersion.data,
        version,
        now,
      );
      if ("boxes" in restored) {
        const { customerName } = await validatePackingReferences(
          tx,
          restored,
          auth.userId,
          false,
        );
        restored = {
          ...restored,
          customerName,
        };
      } else {
        const resolved = await validateChallanReferences(
          tx,
          restored,
          auth.userId,
          false,
        );
        restored = {
          ...restored,
          ...resolved,
        };
      }
      await applyOperationStock(tx, previous, restored, now);
      await tx
        .update(operationRecords)
        .set({
          date: restored.date,
          data: JSON.stringify(restored),
          updatedAt: now,
        })
        .where(eq(operationRecords.id, id));
      await appendVersion(tx, {
        entity: kind,
        recordId: id,
        kind: "restore",
        before: previous,
        data: restored,
        userId: auth.userId,
      });
      return { id };
    },
  );
}

export async function listOperationBin(db: Db) {
  return db
    .select()
    .from(operationRecords)
    .where(
      and(
        isNotNull(operationRecords.deletedAt),
        gt(operationRecords.deletedAt, historyCutoff()),
      ),
    )
    .orderBy(desc(operationRecords.deletedAt), desc(operationRecords.id))
    .limit(50);
}

export function operationBinItem(
  row: Pick<Row, "id" | "kind" | "data" | "deletedAt"> & {
    companyName: string | null;
  },
): RecycleItem | null {
  if (!row.deletedAt || (row.kind !== "packing" && row.kind !== "challan")) {
    return null;
  }
  const record = decode(row.kind, row);
  return {
    entity: row.kind,
    id: row.id,
    title:
      "boxes" in record
        ? record.lotNo || "Packing entry"
        : `${record.challanNo} · ${record.partyName}`,
    description: `${fmtDay(record.date)} · ${fmtKg(record.totalNetKg)} kg`,
    companyName: row.companyName,
    deletedAt: row.deletedAt,
    purgeAt: new Date(
      Date.parse(row.deletedAt) + (Date.now() - Date.parse(historyCutoff())),
    ).toISOString(),
  };
}
