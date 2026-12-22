import { sql, type SQL } from "drizzle-orm";
import { operationRecords } from "../db/schema";
import type { Database } from "../lib/db";
import type { PackingGoodTotals } from "./operation-register-rules";

const BOX_INDEX_ROWS = 100;
const TARE_INDEX_ROWS = 50;

const boxIndexes = sql`(SELECT 0 AS n${sql.join(
  Array.from(
    { length: BOX_INDEX_ROWS - 1 },
    (_, index) => sql` UNION ALL SELECT ${index + 1} AS n`,
  ),
  sql``,
)})`;

const tareIndexes = sql`(SELECT 0 AS n${sql.join(
  Array.from(
    { length: TARE_INDEX_ROWS - 1 },
    (_, index) => sql` UNION ALL SELECT ${index + 1} AS n`,
  ),
  sql``,
)})`;

function boxRaw(data: SQL | typeof operationRecords.data, field: string) {
  return sql`JSON_EXTRACT(${data}, CONCAT('$.boxes[', box_indexes.n, '].${sql.raw(field)}'))`;
}

function boxField(data: SQL | typeof operationRecords.data, field: string) {
  return sql`JSON_UNQUOTE(${boxRaw(data, field)})`;
}

function boxLength(data: SQL | typeof operationRecords.data) {
  return sql`CASE WHEN JSON_VALID(${data}) THEN CASE WHEN JSON_TYPE(JSON_EXTRACT(${data}, '$.boxes')) = 'ARRAY' THEN JSON_LENGTH(${data}, '$.boxes') ELSE 0 END ELSE 0 END`;
}

function tareLength(data: SQL | typeof operationRecords.data) {
  return sql`CASE WHEN JSON_VALID(${data}) THEN CASE WHEN JSON_TYPE(JSON_EXTRACT(${data}, '$.tareItems')) = 'ARRAY' THEN JSON_LENGTH(${data}, '$.tareItems') ELSE 0 END ELSE 0 END`;
}

function tareField(data: SQL | typeof operationRecords.data, field: string) {
  return sql`JSON_UNQUOTE(JSON_EXTRACT(${data}, CONCAT('$.tareItems[', tare_indexes.n, '].${sql.raw(field)}')))`;
}

function tareWeightSql(data: SQL | typeof operationRecords.data) {
  return sql`CAST(COALESCE(JSON_EXTRACT(${data}, CONCAT('$.tareItems[', tare_indexes.n, '].weightKg')), 0) AS DOUBLE)`;
}

function boxDirectLess(data: SQL | typeof operationRecords.data) {
  return sql`CASE WHEN COALESCE(JSON_TYPE(${boxRaw(data, "lessKg")}), 'NULL') <> 'NULL' THEN 1 ELSE 0 END`;
}

function boxGrossKg(data: SQL | typeof operationRecords.data) {
  return sql`ROUND(CAST(COALESCE(NULLIF(${boxField(data, "grossKg")}, ''), '0') AS DOUBLE), 3)`;
}

function boxCones(data: SQL | typeof operationRecords.data) {
  return sql`CAST(COALESCE(NULLIF(${boxField(data, "cones")}, ''), '0') AS DOUBLE)`;
}

function boxBaseTareKg(data: SQL | typeof operationRecords.data) {
  return sql`ROUND(CAST(COALESCE(NULLIF(${boxField(data, "baseTareKg")}, ''), '0') AS DOUBLE), 3)`;
}

function boxDirectLessKg(data: SQL | typeof operationRecords.data) {
  return sql`ROUND(CAST(COALESCE(NULLIF(${boxField(data, "lessKg")}, ''), '0') AS DOUBLE), 3)`;
}

function boxLessKg(data: SQL | typeof operationRecords.data) {
  const cones = boxCones(data);
  const tareItemKg = sql`ROUND(CASE WHEN ${tareField(data, "appliesTo")} = 'row' THEN ${tareWeightSql(data)} ELSE ${cones} * ${tareWeightSql(data)} END, 3)`;
  const formulaLessKg = sql`ROUND(${boxBaseTareKg(data)} + (
    SELECT COALESCE(SUM(${tareItemKg}), 0)
    FROM ${tareIndexes} tare_indexes
    WHERE tare_indexes.n < ${tareLength(data)}
  ), 3)`;
  return sql`CASE WHEN ${boxDirectLess(data)} = 1 THEN ${boxDirectLessKg(data)} ELSE ${formulaLessKg} END`;
}

function boxWeightSql(data: SQL | typeof operationRecords.data) {
  return {
    grossKg: boxGrossKg(data),
    cones: boxCones(data),
    lessKg: boxLessKg(data),
  };
}

function boxNumber(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** SQL expression for one packing record's good-only net kilograms. */
export function packingGoodNetKgSql(): SQL<number> {
  const data = operationRecords.data;
  const { grossKg, lessKg } = boxWeightSql(data);
  const reject = sql`CASE WHEN ${boxField(data, "isReject")} = 'true' THEN 1 ELSE 0 END`;
  return sql<number>`(
    SELECT ROUND(COALESCE(SUM(ROUND(${grossKg} - ${lessKg}, 3)), 0), 3)
    FROM ${boxIndexes} box_indexes
    WHERE box_indexes.n < ${boxLength(data)}
      AND ${reject} = 0
  )`;
}

function packingBoxCountSql(rejectBoxes: boolean): SQL<number> {
  const data = operationRecords.data;
  const reject = sql`CASE WHEN ${boxField(data, "isReject")} = 'true' THEN 1 ELSE 0 END`;
  return sql<number>`(
    SELECT COALESCE(SUM(CASE WHEN ${reject} = ${rejectBoxes ? 1 : 0} THEN 1 ELSE 0 END), 0)
    FROM ${boxIndexes} box_indexes
    WHERE box_indexes.n < ${boxLength(data)}
  )`;
}

/** SQL expression for one packing record's good-only box count. */
export function packingGoodBoxCountSql(): SQL<number> {
  return packingBoxCountSql(false);
}

/** SQL expression for one packing record's reject box count. */
export function packingRejectBoxCountSql(): SQL<number> {
  return packingBoxCountSql(true);
}

export type PackingGoodSummary = PackingGoodTotals & {
  count: number;
};

/**
 * Aggregates good-only box totals for every packing record matching the
 * supplied predicate. Recursive index tables expand each record's JSON boxes
 * and tare items inside the database, so stale stored totals never enter the
 * result and no record payloads are sent to the worker.
 */
export async function readPackingGoodSummary(
  db: Database,
  matching: SQL | undefined,
): Promise<PackingGoodSummary> {
  const where = matching ?? sql`1 = 1`;
  const data = operationRecords.data;
  const matchedData = sql`matched_records.data`;
  const result = await db.execute<Record<string, unknown>>(
    sql`
      WITH RECURSIVE box_indexes (n) AS (
        SELECT 0
        UNION ALL
        SELECT n + 1 FROM box_indexes WHERE n < 99
      ),
      tare_indexes (n) AS (
        SELECT 0
        UNION ALL
        SELECT n + 1 FROM tare_indexes WHERE n < 49
      ),
      matched_records AS (
        SELECT ${operationRecords.id} AS id, ${data} AS data
        FROM ${operationRecords}
        WHERE ${where}
      ),
      record_tare AS (
        SELECT
          matched_records.id AS record_id,
          (
            SELECT ROUND(COALESCE(SUM(CASE WHEN ${tareField(matchedData, "appliesTo")} = 'row' THEN ${tareWeightSql(matchedData)} ELSE 0 END), 0), 3)
            FROM tare_indexes
            WHERE tare_indexes.n < ${tareLength(matchedData)}
          ) AS row_tare_kg,
          (
            SELECT ROUND(COALESCE(SUM(CASE WHEN ${tareField(matchedData, "appliesTo")} = 'row' THEN 0 ELSE ${tareWeightSql(matchedData)} END), 0), 3)
            FROM tare_indexes
            WHERE tare_indexes.n < ${tareLength(matchedData)}
          ) AS cone_tare_kg
        FROM matched_records
      ),
      box_values AS (
        SELECT
          matched_records.id AS record_id,
          CASE WHEN ${boxField(matchedData, "isReject")} = 'true' THEN 1 ELSE 0 END AS is_reject,
          ${boxGrossKg(matchedData)} AS gross_kg,
          CASE WHEN ${boxDirectLess(matchedData)} = 1
            THEN ${boxDirectLessKg(matchedData)}
            ELSE ROUND(${boxBaseTareKg(matchedData)} + record_tare.row_tare_kg + ${boxCones(matchedData)} * record_tare.cone_tare_kg, 3)
          END AS less_kg,
          ${boxCones(matchedData)} AS cones
        FROM matched_records
        INNER JOIN record_tare ON record_tare.record_id = matched_records.id
        INNER JOIN box_indexes
          ON box_indexes.n < CASE WHEN JSON_VALID(matched_records.data) THEN CASE WHEN JSON_TYPE(JSON_EXTRACT(matched_records.data, '$.boxes')) = 'ARRAY' THEN JSON_LENGTH(matched_records.data, '$.boxes') ELSE 0 END ELSE 0 END
      ),
      box_rows AS (
        SELECT
          record_id,
          is_reject,
          gross_kg,
          less_kg,
          cones
        FROM box_values
      )
      SELECT
        (SELECT COUNT(*) FROM matched_records) AS record_count,
        COALESCE(SUM(CASE WHEN is_reject = 0 THEN 1 ELSE 0 END), 0) AS total_boxes,
        ROUND(COALESCE(SUM(CASE WHEN is_reject = 0 THEN gross_kg ELSE 0 END), 0), 3) AS total_gross_kg,
        ROUND(COALESCE(SUM(CASE WHEN is_reject = 0 THEN less_kg ELSE 0 END), 0), 3) AS total_less_kg,
        ROUND(COALESCE(SUM(CASE WHEN is_reject = 0 THEN ROUND(gross_kg - less_kg, 3) ELSE 0 END), 0), 3) AS total_net_kg,
        COALESCE(SUM(CASE WHEN is_reject = 0 THEN cones ELSE 0 END), 0) AS total_cones,
        COALESCE(SUM(CASE WHEN is_reject = 1 THEN 1 ELSE 0 END), 0) AS reject_boxes,
        ROUND(COALESCE(SUM(CASE WHEN is_reject = 1 THEN ROUND(gross_kg - less_kg, 3) ELSE 0 END), 0), 3) AS reject_net_kg
      FROM box_rows
    `,
    "objects",
  );
  const row = result[0];
  return {
    count: boxNumber(row?.record_count),
    totalBoxes: boxNumber(row?.total_boxes),
    totalGrossKg: boxNumber(row?.total_gross_kg),
    totalLessKg: boxNumber(row?.total_less_kg),
    totalNetKg: boxNumber(row?.total_net_kg),
    totalCones: boxNumber(row?.total_cones),
    rejectBoxes: boxNumber(row?.reject_boxes),
    rejectNetKg: boxNumber(row?.reject_net_kg),
  };
}
