DELETE FROM `operation_series_settings` WHERE `series` = 'RT1';--> statement-breakpoint
DELETE FROM `operation_sequences` WHERE `series` = 'RT1';--> statement-breakpoint
DELETE FROM `operation_batch_allocations`
WHERE `record_id` IN (
  SELECT `id` FROM `operation_records`
  WHERE `kind` = 'challan'
    AND JSON_VALID(`data`)
    AND JSON_UNQUOTE(JSON_EXTRACT(`data`, '$.challanType')) IN ('return', 'custom')
);--> statement-breakpoint
DELETE FROM `packing_box_links`
WHERE `packing_id` IN (
  SELECT `id` FROM `operation_records`
  WHERE `kind` = 'challan'
    AND JSON_VALID(`data`)
    AND JSON_UNQUOTE(JSON_EXTRACT(`data`, '$.challanType')) IN ('return', 'custom')
);--> statement-breakpoint
UPDATE `operation_records`
SET `data` = REGEXP_REPLACE(
    JSON_SET(
      JSON_REMOVE(`data`, '$.orderLink'),
      '$.challanType', 'custom',
      '$.orderId', NULL,
      '$.orderNo', ''
    ),
    '"sourceBatchId"[[:space:]]*:[[:space:]]*"[^"]*"',
    '"sourceBatchId":null'
  ),
  `updated_at` = CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')
WHERE `kind` = 'challan'
  AND JSON_VALID(`data`)
  AND JSON_UNQUOTE(JSON_EXTRACT(`data`, '$.challanType')) IN ('return', 'custom');--> statement-breakpoint
UPDATE `history`
SET `data` = REGEXP_REPLACE(
    JSON_SET(
      JSON_REMOVE(`data`, '$.orderLink'),
      '$.challanType', 'custom',
      '$.orderId', NULL,
      '$.orderNo', ''
    ),
    '"sourceBatchId"[[:space:]]*:[[:space:]]*"[^"]*"',
    '"sourceBatchId":null'
  )
WHERE `entity` = 'challan'
  AND JSON_VALID(`data`)
  AND JSON_UNQUOTE(JSON_EXTRACT(`data`, '$.challanType')) IN ('return', 'custom');--> statement-breakpoint
UPDATE `history`
SET `before_data` = REGEXP_REPLACE(
    JSON_SET(
      JSON_REMOVE(`before_data`, '$.orderLink'),
      '$.challanType', 'custom',
      '$.orderId', NULL,
      '$.orderNo', ''
    ),
    '"sourceBatchId"[[:space:]]*:[[:space:]]*"[^"]*"',
    '"sourceBatchId":null'
  )
WHERE `entity` = 'challan'
  AND JSON_VALID(`before_data`)
  AND JSON_UNQUOTE(JSON_EXTRACT(`before_data`, '$.challanType')) IN ('return', 'custom');--> statement-breakpoint
UPDATE `batches`
LEFT JOIN (
  SELECT `batch_id`, ROUND(SUM(`net_kg`), 3) AS `net_kg`
  FROM (
    SELECT
      JSON_UNQUOTE(JSON_EXTRACT(`rec`.`data`, CONCAT('$.rows[', `idx`.`n`, '].sourceBatchId'))) AS `batch_id`,
      ROUND(
        ROUND(COALESCE(CASE WHEN JSON_TYPE(JSON_EXTRACT(`rec`.`data`, CONCAT('$.rows[', `idx`.`n`, '].grossKg'))) IN ('STRING', 'INTEGER', 'UNSIGNED INTEGER', 'DOUBLE', 'DECIMAL') THEN CAST(JSON_UNQUOTE(JSON_EXTRACT(`rec`.`data`, CONCAT('$.rows[', `idx`.`n`, '].grossKg'))) AS DOUBLE) END, 0), 3)
        - ROUND(COALESCE(CASE WHEN JSON_TYPE(JSON_EXTRACT(`rec`.`data`, CONCAT('$.rows[', `idx`.`n`, '].lessKg'))) IN ('STRING', 'INTEGER', 'UNSIGNED INTEGER', 'DOUBLE', 'DECIMAL') THEN CAST(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(`rec`.`data`, CONCAT('$.rows[', `idx`.`n`, '].lessKg'))), '') AS DOUBLE) END, 0), 3),
        3
      ) AS `net_kg`
    FROM `operation_records` `rec`
    INNER JOIN (
      SELECT 0 AS `n`
      UNION ALL SELECT 1 AS `n`
      UNION ALL SELECT 2 AS `n`
      UNION ALL SELECT 3 AS `n`
      UNION ALL SELECT 4 AS `n`
      UNION ALL SELECT 5 AS `n`
      UNION ALL SELECT 6 AS `n`
      UNION ALL SELECT 7 AS `n`
      UNION ALL SELECT 8 AS `n`
      UNION ALL SELECT 9 AS `n`
      UNION ALL SELECT 10 AS `n`
      UNION ALL SELECT 11 AS `n`
      UNION ALL SELECT 12 AS `n`
      UNION ALL SELECT 13 AS `n`
      UNION ALL SELECT 14 AS `n`
      UNION ALL SELECT 15 AS `n`
      UNION ALL SELECT 16 AS `n`
      UNION ALL SELECT 17 AS `n`
      UNION ALL SELECT 18 AS `n`
      UNION ALL SELECT 19 AS `n`
      UNION ALL SELECT 20 AS `n`
      UNION ALL SELECT 21 AS `n`
      UNION ALL SELECT 22 AS `n`
      UNION ALL SELECT 23 AS `n`
      UNION ALL SELECT 24 AS `n`
      UNION ALL SELECT 25 AS `n`
      UNION ALL SELECT 26 AS `n`
      UNION ALL SELECT 27 AS `n`
      UNION ALL SELECT 28 AS `n`
      UNION ALL SELECT 29 AS `n`
      UNION ALL SELECT 30 AS `n`
      UNION ALL SELECT 31 AS `n`
      UNION ALL SELECT 32 AS `n`
      UNION ALL SELECT 33 AS `n`
      UNION ALL SELECT 34 AS `n`
      UNION ALL SELECT 35 AS `n`
      UNION ALL SELECT 36 AS `n`
      UNION ALL SELECT 37 AS `n`
      UNION ALL SELECT 38 AS `n`
      UNION ALL SELECT 39 AS `n`
      UNION ALL SELECT 40 AS `n`
      UNION ALL SELECT 41 AS `n`
      UNION ALL SELECT 42 AS `n`
      UNION ALL SELECT 43 AS `n`
      UNION ALL SELECT 44 AS `n`
      UNION ALL SELECT 45 AS `n`
      UNION ALL SELECT 46 AS `n`
      UNION ALL SELECT 47 AS `n`
      UNION ALL SELECT 48 AS `n`
      UNION ALL SELECT 49 AS `n`
      UNION ALL SELECT 50 AS `n`
      UNION ALL SELECT 51 AS `n`
      UNION ALL SELECT 52 AS `n`
      UNION ALL SELECT 53 AS `n`
      UNION ALL SELECT 54 AS `n`
      UNION ALL SELECT 55 AS `n`
      UNION ALL SELECT 56 AS `n`
      UNION ALL SELECT 57 AS `n`
      UNION ALL SELECT 58 AS `n`
      UNION ALL SELECT 59 AS `n`
      UNION ALL SELECT 60 AS `n`
      UNION ALL SELECT 61 AS `n`
      UNION ALL SELECT 62 AS `n`
      UNION ALL SELECT 63 AS `n`
      UNION ALL SELECT 64 AS `n`
      UNION ALL SELECT 65 AS `n`
      UNION ALL SELECT 66 AS `n`
      UNION ALL SELECT 67 AS `n`
      UNION ALL SELECT 68 AS `n`
      UNION ALL SELECT 69 AS `n`
      UNION ALL SELECT 70 AS `n`
      UNION ALL SELECT 71 AS `n`
      UNION ALL SELECT 72 AS `n`
      UNION ALL SELECT 73 AS `n`
      UNION ALL SELECT 74 AS `n`
      UNION ALL SELECT 75 AS `n`
      UNION ALL SELECT 76 AS `n`
      UNION ALL SELECT 77 AS `n`
      UNION ALL SELECT 78 AS `n`
      UNION ALL SELECT 79 AS `n`
      UNION ALL SELECT 80 AS `n`
      UNION ALL SELECT 81 AS `n`
      UNION ALL SELECT 82 AS `n`
      UNION ALL SELECT 83 AS `n`
      UNION ALL SELECT 84 AS `n`
      UNION ALL SELECT 85 AS `n`
      UNION ALL SELECT 86 AS `n`
      UNION ALL SELECT 87 AS `n`
      UNION ALL SELECT 88 AS `n`
      UNION ALL SELECT 89 AS `n`
      UNION ALL SELECT 90 AS `n`
      UNION ALL SELECT 91 AS `n`
      UNION ALL SELECT 92 AS `n`
      UNION ALL SELECT 93 AS `n`
      UNION ALL SELECT 94 AS `n`
      UNION ALL SELECT 95 AS `n`
      UNION ALL SELECT 96 AS `n`
      UNION ALL SELECT 97 AS `n`
      UNION ALL SELECT 98 AS `n`
      UNION ALL SELECT 99 AS `n`
    ) `idx`
      ON `idx`.`n` < CASE WHEN JSON_VALID(`rec`.`data`) THEN CASE WHEN JSON_TYPE(JSON_EXTRACT(`rec`.`data`, '$.rows')) = 'ARRAY' THEN JSON_LENGTH(`rec`.`data`, '$.rows') ELSE 0 END ELSE 0 END
    WHERE `rec`.`deleted_at` IS NULL
      AND JSON_VALID(`rec`.`data`)
      AND (
        `rec`.`kind` = 'job_work_send'
        OR (
          `rec`.`kind` = 'challan'
          AND JSON_UNQUOTE(JSON_EXTRACT(`rec`.`data`, '$.challanType')) = 'delivery'
        )
      )
      AND JSON_TYPE(JSON_EXTRACT(`rec`.`data`, CONCAT('$.rows[', `idx`.`n`, '].sourceBatchId'))) = 'STRING'
      AND JSON_UNQUOTE(JSON_EXTRACT(`rec`.`data`, CONCAT('$.rows[', `idx`.`n`, '].sourceBatchId'))) <> ''
  ) `live_rows`
  GROUP BY `batch_id`
) `live_totals` ON `live_totals`.`batch_id` = `batches`.`id`
SET `batches`.`allocated_kg` = COALESCE(`live_totals`.`net_kg`, 0),
    `batches`.`stock_revision` = `batches`.`stock_revision` + 1,
    `batches`.`updated_at` = CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')
WHERE `batches`.`allocated_kg` <> COALESCE(`live_totals`.`net_kg`, 0);--> statement-breakpoint
ALTER TABLE `operation_series_settings` ADD `prefix` varchar(24);--> statement-breakpoint
ALTER TABLE `operation_series_settings` ADD `suffix` varchar(24);
