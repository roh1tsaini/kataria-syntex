CREATE TABLE `challan_drafts` (
	`id` varchar(36) PRIMARY KEY,
	`company_id` varchar(36) NOT NULL,
	`challan_type` varchar(24) NOT NULL,
	`data` longtext NOT NULL,
	`revision` int NOT NULL DEFAULT 1,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL
);
--> statement-breakpoint
RENAME TABLE `packing_box_links` TO `operation_box_links`;--> statement-breakpoint
ALTER TABLE `operation_box_links` RENAME COLUMN `packing_id` TO `record_id`;--> statement-breakpoint
CREATE INDEX `idx_challan_drafts_company` ON `challan_drafts` (`company_id`,`updated_at`,`id`);--> statement-breakpoint
DELETE FROM `operation_batch_allocations` WHERE `batch_id` IN (SELECT l.`batch_id` FROM `operation_box_links` l INNER JOIN `operation_records` r ON r.`id` = l.`record_id` WHERE r.`kind` = 'packing');--> statement-breakpoint
DELETE FROM `batches` WHERE `id` IN (SELECT l.`batch_id` FROM `operation_box_links` l INNER JOIN `operation_records` r ON r.`id` = l.`record_id` WHERE r.`kind` = 'packing');--> statement-breakpoint
DELETE FROM `operation_box_links` WHERE `record_id` IN (SELECT `id` FROM `operation_records` WHERE `kind` = 'packing');--> statement-breakpoint
DELETE FROM `history` WHERE `entity` = 'packing';--> statement-breakpoint
DELETE FROM `history_version_counters` WHERE `key` LIKE 'packing:%';--> statement-breakpoint
DELETE FROM `operation_records` WHERE `kind` = 'packing';
