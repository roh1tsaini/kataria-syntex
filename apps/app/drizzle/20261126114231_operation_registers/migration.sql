CREATE TABLE `operation_batch_allocations` (
	`record_id` varchar(36) NOT NULL,
	`batch_id` varchar(36) NOT NULL,
	CONSTRAINT PRIMARY KEY(`record_id`,`batch_id`)
);
--> statement-breakpoint
CREATE TABLE `operation_records` (
	`id` varchar(36) PRIMARY KEY,
	`kind` varchar(24) NOT NULL,
	`company_id` varchar(36),
	`date` varchar(10) NOT NULL,
	`data` longtext NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);
--> statement-breakpoint
CREATE TABLE `operation_sequences` (
	`scope` varchar(36) NOT NULL,
	`series` varchar(16) NOT NULL,
	`financial_year` varchar(10) NOT NULL DEFAULT '',
	`next_number` int NOT NULL,
	CONSTRAINT PRIMARY KEY(`scope`,`series`,`financial_year`)
);
--> statement-breakpoint
CREATE TABLE `packing_box_links` (
	`batch_id` varchar(36) PRIMARY KEY,
	`packing_id` varchar(36) NOT NULL,
	`box_no` varchar(32) NOT NULL,
	`gross_kg` double NOT NULL,
	`less_kg` double NOT NULL,
	`cones` int NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_operation_batch_allocations_batch` ON `operation_batch_allocations` (`batch_id`);--> statement-breakpoint
CREATE INDEX `idx_operation_records_register` ON `operation_records` (`kind`,`company_id`,`deleted_at`,`date`,`id`);--> statement-breakpoint
CREATE INDEX `idx_operation_records_bin` ON `operation_records` (`deleted_at`,`id`);--> statement-breakpoint
UPDATE `work_roles`
SET `permissions` = JSON_ARRAY('stock.view', 'orders.view', 'orders.manage', 'receipts.manage', 'job_work.manage', 'job_work.settle', 'masters.manage', 'packing.manage', 'challans.manage', 'history.restore'),
    `version` = `version` + 1
WHERE `all_work_permissions` = 1;
