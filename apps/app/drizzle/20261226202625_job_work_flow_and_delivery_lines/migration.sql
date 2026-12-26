CREATE TABLE `delivery_lines` (
	`id` varchar(36) PRIMARY KEY,
	`record_id` varchar(36) NOT NULL,
	`company_id` varchar(36) NOT NULL,
	`order_id` varchar(36),
	`order_line_id` varchar(36),
	`lot_id` varchar(36),
	`cones` int,
	`net_kg` double NOT NULL,
	`deleted_at` varchar(24)
);
--> statement-breakpoint
CREATE TABLE `job_work_lot_orders` (
	`lot_id` varchar(36) NOT NULL,
	`order_id` varchar(36) NOT NULL,
	`order_line_id` varchar(36) NOT NULL,
	`cones` int,
	`position` int NOT NULL,
	CONSTRAINT PRIMARY KEY(`lot_id`,`position`)
);
--> statement-breakpoint
CREATE TABLE `job_work_lots` (
	`id` varchar(36) PRIMARY KEY,
	`record_id` varchar(36) NOT NULL,
	`company_id` varchar(36) NOT NULL,
	`position` int NOT NULL,
	`lot_no` varchar(60) NOT NULL,
	`denier` varchar(60) NOT NULL,
	`color_id` varchar(36),
	`job_worker_id` varchar(36) NOT NULL,
	`date` varchar(10) NOT NULL,
	`sent_cones` int,
	`sent_kg` double,
	`is_redye` int NOT NULL DEFAULT 0,
	`closed_at` varchar(24),
	`lost_cones` int NOT NULL DEFAULT 0,
	`lost_kg` double NOT NULL DEFAULT 0,
	`rejects_removed_cones` int NOT NULL DEFAULT 0,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);
--> statement-breakpoint
CREATE TABLE `job_work_redyes` (
	`source_lot_id` varchar(36) NOT NULL,
	`target_lot_id` varchar(36) NOT NULL,
	`cones` int NOT NULL,
	CONSTRAINT PRIMARY KEY(`source_lot_id`,`target_lot_id`)
);
--> statement-breakpoint
CREATE TABLE `job_work_returns` (
	`id` varchar(36) PRIMARY KEY,
	`lot_id` varchar(36) NOT NULL,
	`company_id` varchar(36) NOT NULL,
	`date` varchar(10) NOT NULL,
	`cones` int,
	`kg` double,
	`rejected_cones` int NOT NULL DEFAULT 0,
	`rejected_kg` double NOT NULL DEFAULT 0,
	`note` varchar(1000) NOT NULL DEFAULT '',
	`created_by` varchar(36) NOT NULL,
	`created_at` varchar(24) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `order_line_progress` (
	`order_line_id` varchar(36) PRIMARY KEY,
	`company_id` varchar(36) NOT NULL,
	`ordered_cones` int,
	`ordered_kg` double,
	`sent_cones` int NOT NULL DEFAULT 0,
	`sent_kg` double NOT NULL DEFAULT 0,
	`to_send_cones` int,
	`to_send_kg` double,
	`pending_cones` int NOT NULL DEFAULT 0,
	`pending_kg` double NOT NULL DEFAULT 0,
	`good_cones` int NOT NULL DEFAULT 0,
	`good_kg` double NOT NULL DEFAULT 0,
	`ready_cones` int,
	`ready_kg` double,
	`rejected_cones` int NOT NULL DEFAULT 0,
	`rejected_open_cones` int NOT NULL DEFAULT 0,
	`lost_cones` int NOT NULL DEFAULT 0,
	`lost_kg` double NOT NULL DEFAULT 0,
	`delivered_cones` int NOT NULL DEFAULT 0,
	`delivered_kg` double NOT NULL DEFAULT 0,
	`weighed_sent_kg` double,
	`weighed_returned_kg` double,
	`counted` int NOT NULL DEFAULT 1,
	`has_return` int NOT NULL DEFAULT 0,
	`has_open_lot` int NOT NULL DEFAULT 0,
	`need_to_send` int NOT NULL DEFAULT 0,
	`need_at_worker` int NOT NULL DEFAULT 0,
	`need_ready` int NOT NULL DEFAULT 0,
	`stage` varchar(20) NOT NULL DEFAULT 'not_sent',
	`updated_at` varchar(24) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `order_lines` ADD `finished_by` varchar(36);--> statement-breakpoint
CREATE INDEX `idx_delivery_lines_record` ON `delivery_lines` (`record_id`);--> statement-breakpoint
CREATE INDEX `idx_delivery_lines_line` ON `delivery_lines` (`company_id`,`deleted_at`,`order_line_id`);--> statement-breakpoint
CREATE INDEX `idx_delivery_lines_order` ON `delivery_lines` (`company_id`,`deleted_at`,`order_id`);--> statement-breakpoint
CREATE INDEX `idx_delivery_lines_lot` ON `delivery_lines` (`company_id`,`deleted_at`,`lot_id`);--> statement-breakpoint
CREATE INDEX `idx_jw_lot_orders_line` ON `job_work_lot_orders` (`order_line_id`);--> statement-breakpoint
CREATE INDEX `idx_jw_lot_orders_order` ON `job_work_lot_orders` (`order_id`);--> statement-breakpoint
CREATE INDEX `idx_jw_lots_company_date` ON `job_work_lots` (`company_id`,`deleted_at`,`date`,`id`);--> statement-breakpoint
CREATE INDEX `idx_jw_lots_record_pos` ON `job_work_lots` (`record_id`,`position`);--> statement-breakpoint
CREATE INDEX `idx_jw_lots_company_worker` ON `job_work_lots` (`company_id`,`deleted_at`,`job_worker_id`,`closed_at`);--> statement-breakpoint
CREATE INDEX `idx_jw_lots_company_lot_no` ON `job_work_lots` (`company_id`,`deleted_at`,`lot_no`);--> statement-breakpoint
CREATE INDEX `idx_jw_redyes_target` ON `job_work_redyes` (`target_lot_id`);--> statement-breakpoint
CREATE INDEX `idx_jw_returns_lot_date` ON `job_work_returns` (`lot_id`,`date`,`id`);--> statement-breakpoint
CREATE INDEX `idx_jw_returns_company_date` ON `job_work_returns` (`company_id`,`date`);--> statement-breakpoint
CREATE INDEX `idx_olp_company_needs` ON `order_line_progress` (`company_id`,`need_to_send`,`need_at_worker`,`need_ready`);--> statement-breakpoint
CREATE INDEX `idx_olp_company_stage` ON `order_line_progress` (`company_id`,`stage`);--> statement-breakpoint
ALTER TABLE `locations` DROP COLUMN `title`;--> statement-breakpoint
ALTER TABLE `orders` DROP COLUMN `delivery_location_name`;