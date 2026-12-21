import { sql, type SQL } from "drizzle-orm";
import { operationRecords } from "../db/schema";
import type { Database } from "../lib/db";
import type { PackingGoodTotals } from "./operation-register-rules";

const BOX_INDEX_ROWS = 100;

const boxIndexes = sql`(SELECT 0 AS n${sql.join(
  Array.from(
    { length: BOX_INDEX_ROWS - 1 },
    (_, index) => sql` UNION ALL SELECT ${index + 1} AS n`,
  ),
  sql``,
)})`;

function boxField(data: SQL | typeof operationRecords.data, field: string) {
  return sql`JSON_UNQUOTE(JSON_EXTRACT(${data}, CONCAT('$.boxes[', box_indexes.n, '].${sql.raw(field)}')))`;
}

function boxLength(data: SQL | typeof operationRecords.data) {
  return sql`CASE WHEN JSON_VALID(${data}) THEN CASE WHEN JSON_TYPE(JSON_EXTRACT(${data}, '$.boxes')) = 'ARRAY' THEN JSON_LENGTH(${data}, '$.boxes') ELSE 0 END ELSE 0 END`;
}

function boxNumber(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** SQL expression for one packing record's good-only net kilograms. */
export function packingGoodNetKgSql(): SQL<number> {
  const data = operationRecords.data;
  const factor = sql`CASE WHEN ${boxField(data, "unit")} = 'g' THEN 1000 ELSE 1 END`;
  const grossKg = sql`ROUND(CAST(COALESCE(NULLIF(${boxField(data, "gross")}, ''), '0') AS DOUBLE) / ${factor}, 3)`;
  const lessKg = sql`ROUND(
    CASE WHEN ${boxField(data, "manualLess")} = 'true'
      THEN CAST(COALESCE(NULLIF(${boxField(data, "less")}, ''), '0') AS DOUBLE) / ${factor}
      ELSE (
        CAST(COALESCE(NULLIF(${boxField(data, "cones")}, ''), '0') AS DOUBLE)
          * CAST(COALESCE(JSON_EXTRACT(${data}, '$.tubeGrams'), 0) AS DOUBLE)
          + CAST(COALESCE(JSON_EXTRACT(${data}, '$.boxGrams'), 0) AS DOUBLE)
      ) / 1000
    END,
    3
  )`;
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
 * supplied predicate. The recursive index table expands each record's JSON
 * boxes array inside the database, so stale stored totals never enter the
 * result and no record payloads are sent to the worker.
 */
export async function readPackingGoodSummary(
  db: Database,
  matching: SQL | undefined,
): Promise<PackingGoodSummary> {
  const where = matching ?? sql`1 = 1`;
  const data = operationRecords.data;
  const matchedData = sql`matched_records.data`;
  const boxPath = (field: string) =>
    sql`JSON_UNQUOTE(JSON_EXTRACT(${matchedData}, CONCAT('$.boxes[', box_indexes.n, '].${sql.raw(field)}')))`;
  const result = await db.execute<Record<string, unknown>>(
    sql`
      WITH RECURSIVE box_indexes (n) AS (
        SELECT 0
        UNION ALL
        SELECT n + 1 FROM box_indexes WHERE n < 99
      ),
      matched_records AS (
        SELECT ${operationRecords.id} AS id, ${data} AS data
        FROM ${operationRecords}
        WHERE ${where}
      ),
      box_values AS (
        SELECT
          matched_records.id AS record_id,
          CASE WHEN ${boxPath("isReject")} = 'true' THEN 1 ELSE 0 END AS is_reject,
          CAST(COALESCE(NULLIF(${boxPath("gross")}, ''), '0') AS DOUBLE) AS gross_value,
          CAST(COALESCE(NULLIF(${boxPath("less")}, ''), '0') AS DOUBLE) AS less_value,
          CAST(COALESCE(NULLIF(${boxPath("cones")}, ''), '0') AS DOUBLE) AS cones_value,
          CASE WHEN ${boxPath("unit")} = 'g' THEN 1000 ELSE 1 END AS factor_value,
          CASE WHEN ${boxPath("manualLess")} = 'true' THEN 1 ELSE 0 END AS manual_value,
          CAST(COALESCE(JSON_EXTRACT(matched_records.data, '$.tubeGrams'), 0) AS DOUBLE) AS tube_value,
          CAST(COALESCE(JSON_EXTRACT(matched_records.data, '$.boxGrams'), 0) AS DOUBLE) AS box_value
        FROM matched_records
        INNER JOIN box_indexes
          ON box_indexes.n < CASE WHEN JSON_VALID(matched_records.data) THEN CASE WHEN JSON_TYPE(JSON_EXTRACT(matched_records.data, '$.boxes')) = 'ARRAY' THEN JSON_LENGTH(matched_records.data, '$.boxes') ELSE 0 END ELSE 0 END
      ),
      box_rows AS (
        SELECT
          record_id,
          is_reject,
          ROUND(gross_value / factor_value, 3) AS gross_kg,
          ROUND(
            CASE WHEN manual_value = 1
              THEN less_value / factor_value
              ELSE (cones_value * tube_value + box_value) / 1000
            END,
            3
          ) AS less_kg,
          cones_value AS cones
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
