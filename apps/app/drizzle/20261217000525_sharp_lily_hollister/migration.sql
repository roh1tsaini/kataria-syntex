DROP TABLE `pvc_tube_ledger`;--> statement-breakpoint
DROP TABLE `pvc_tube_items`;--> statement-breakpoint
UPDATE `work_roles`
SET `permissions` = JSON_REMOVE(
  `permissions`,
  JSON_UNQUOTE(JSON_SEARCH(`permissions`, 'one', 'pvc.manage'))
),
    `version` = `version` + 1
WHERE `all_work_permissions` = 0
  AND JSON_SEARCH(`permissions`, 'one', 'pvc.manage') IS NOT NULL;--> statement-breakpoint
UPDATE `work_roles`
SET `permissions` = JSON_ARRAY('stock.view', 'orders.view', 'orders.manage', 'receipts.manage', 'job_work.manage', 'job_work.settle', 'masters.manage', 'packing.manage', 'challans.manage', 'history.restore'),
    `version` = `version` + 1
WHERE `all_work_permissions` = 1;
