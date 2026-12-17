ALTER TABLE `colour_program_deliveries` DROP FOREIGN KEY `colour_program_deliveries_4PqngBwTDWdi_fkey`;--> statement-breakpoint
ALTER TABLE `shared_document_links` DROP FOREIGN KEY `shared_document_links_job_send_id_job_sends_id_fkey`;--> statement-breakpoint
ALTER TABLE `worker_return_evidence` DROP FOREIGN KEY `worker_return_evidence_arrival_id_worker_arrivals_id_fkey`;--> statement-breakpoint
ALTER TABLE `worker_return_outputs` DROP FOREIGN KEY `worker_return_outputs_arrival_id_worker_arrivals_id_fkey`;--> statement-breakpoint
ALTER TABLE `worker_return_sources` DROP FOREIGN KEY `worker_return_sources_output_id_worker_return_outputs_id_fkey`;--> statement-breakpoint
DROP TABLE `colour_program_deliveries`;--> statement-breakpoint
DROP TABLE `colour_program_entries`;--> statement-breakpoint
DROP TABLE `worker_return_sources`;--> statement-breakpoint
DROP TABLE `worker_return_outputs`;--> statement-breakpoint
DROP TABLE `worker_return_evidence`;--> statement-breakpoint
DROP TABLE `worker_arrivals`;--> statement-breakpoint
DROP TABLE `worker_missing_cases`;--> statement-breakpoint
DROP TABLE `worker_monthly_settlement_events`;--> statement-breakpoint
DROP TABLE `worker_monthly_settlements`;--> statement-breakpoint
DROP TABLE `worker_monthly_hisab`;--> statement-breakpoint
DROP TABLE `worker_quality_openings`;--> statement-breakpoint
DROP TABLE `worker_responsibility_events`;--> statement-breakpoint
DROP TABLE `worker_send_balances`;--> statement-breakpoint
DROP TABLE `job_sends`;--> statement-breakpoint
DROP TABLE `job_sequences`;--> statement-breakpoint
DROP TABLE `raw_entries`;--> statement-breakpoint
DROP TABLE `raw_stock_evidence`;--> statement-breakpoint
DROP INDEX `idx_shared_document_links_send` ON `shared_document_links`;--> statement-breakpoint
ALTER TABLE `shared_document_links` DROP COLUMN `job_send_id`;--> statement-breakpoint
UPDATE `work_roles`
SET `permissions` = JSON_REMOVE(
  `permissions`,
  JSON_UNQUOTE(JSON_SEARCH(`permissions`, 'one', 'receipts.manage'))
),
    `version` = `version` + 1
WHERE `all_work_permissions` = 0
  AND JSON_SEARCH(`permissions`, 'one', 'receipts.manage') IS NOT NULL;--> statement-breakpoint
UPDATE `work_roles`
SET `permissions` = JSON_REMOVE(
  `permissions`,
  JSON_UNQUOTE(JSON_SEARCH(`permissions`, 'one', 'job_work.manage'))
),
    `version` = `version` + 1
WHERE `all_work_permissions` = 0
  AND JSON_SEARCH(`permissions`, 'one', 'job_work.manage') IS NOT NULL;--> statement-breakpoint
UPDATE `work_roles`
SET `permissions` = JSON_REMOVE(
  `permissions`,
  JSON_UNQUOTE(JSON_SEARCH(`permissions`, 'one', 'job_work.settle'))
),
    `version` = `version` + 1
WHERE `all_work_permissions` = 0
  AND JSON_SEARCH(`permissions`, 'one', 'job_work.settle') IS NOT NULL;--> statement-breakpoint
UPDATE `work_roles`
SET `permissions` = JSON_ARRAY('stock.view', 'orders.view', 'orders.manage', 'masters.manage', 'packing.manage', 'challans.manage', 'history.restore'),
    `version` = `version` + 1
WHERE `all_work_permissions` = 1;
