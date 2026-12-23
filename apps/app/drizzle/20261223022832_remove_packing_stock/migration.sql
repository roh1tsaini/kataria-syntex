UPDATE `operation_records`
SET `data` = REGEXP_REPLACE(
    REGEXP_REPLACE(
      CASE WHEN JSON_CONTAINS_PATH(`data`, 'one', '$.alreadyPacked')
        THEN JSON_REMOVE(`data`, '$.alreadyPacked')
        ELSE `data`
      END,
      '"(sourceBatchId|batchId)"[[:space:]]*:[[:space:]]*("[^"]*"|null|[^,}]+)[[:space:]]*,',
      ''
    ),
    ',[[:space:]]*"(sourceBatchId|batchId)"[[:space:]]*:[[:space:]]*("[^"]*"|null|[^,}]+)',
    ''
  )
WHERE JSON_VALID(`data`)
  AND JSON_TYPE(`data`) = 'OBJECT'
  AND (JSON_CONTAINS_PATH(`data`, 'one', '$.alreadyPacked') OR `data` LIKE '%sourceBatchId%' OR `data` LIKE '%batchId%');--> statement-breakpoint
UPDATE `challan_drafts`
SET `data` = REGEXP_REPLACE(
    REGEXP_REPLACE(
      `data`,
      '"(sourceBatchId|batchId)"[[:space:]]*:[[:space:]]*("[^"]*"|null|[^,}]+)[[:space:]]*,',
      ''
    ),
    ',[[:space:]]*"(sourceBatchId|batchId)"[[:space:]]*:[[:space:]]*("[^"]*"|null|[^,}]+)',
    ''
  )
WHERE JSON_VALID(`data`)
  AND JSON_TYPE(`data`) = 'OBJECT'
  AND (`data` LIKE '%sourceBatchId%' OR `data` LIKE '%batchId%');--> statement-breakpoint
UPDATE `history`
SET `data` = REGEXP_REPLACE(
    REGEXP_REPLACE(
      CASE WHEN JSON_CONTAINS_PATH(`data`, 'one', '$.alreadyPacked')
        THEN JSON_REMOVE(`data`, '$.alreadyPacked')
        ELSE `data`
      END,
      '"(sourceBatchId|batchId)"[[:space:]]*:[[:space:]]*("[^"]*"|null|[^,}]+)[[:space:]]*,',
      ''
    ),
    ',[[:space:]]*"(sourceBatchId|batchId)"[[:space:]]*:[[:space:]]*("[^"]*"|null|[^,}]+)',
    ''
  )
WHERE JSON_VALID(`data`)
  AND JSON_TYPE(`data`) = 'OBJECT'
  AND (JSON_CONTAINS_PATH(`data`, 'one', '$.alreadyPacked') OR `data` LIKE '%sourceBatchId%' OR `data` LIKE '%batchId%');--> statement-breakpoint
UPDATE `history`
SET `before_data` = REGEXP_REPLACE(
    REGEXP_REPLACE(
      CASE WHEN JSON_CONTAINS_PATH(`before_data`, 'one', '$.alreadyPacked')
        THEN JSON_REMOVE(`before_data`, '$.alreadyPacked')
        ELSE `before_data`
      END,
      '"(sourceBatchId|batchId)"[[:space:]]*:[[:space:]]*("[^"]*"|null|[^,}]+)[[:space:]]*,',
      ''
    ),
    ',[[:space:]]*"(sourceBatchId|batchId)"[[:space:]]*:[[:space:]]*("[^"]*"|null|[^,}]+)',
    ''
  )
WHERE `before_data` IS NOT NULL
  AND JSON_VALID(`before_data`)
  AND JSON_TYPE(`before_data`) = 'OBJECT'
  AND (JSON_CONTAINS_PATH(`before_data`, 'one', '$.alreadyPacked') OR `before_data` LIKE '%sourceBatchId%' OR `before_data` LIKE '%batchId%');--> statement-breakpoint
DELETE FROM `operation_series_settings` WHERE `series` = 'BOX';--> statement-breakpoint
DELETE FROM `operation_sequences` WHERE `series` = 'BOX';--> statement-breakpoint
DROP TABLE `batches`;--> statement-breakpoint
DROP TABLE `operation_batch_allocations`;--> statement-breakpoint
DROP TABLE `operation_box_links`;
