DELETE FROM `job_work_returns`;--> statement-breakpoint
DELETE FROM `job_work_redyes`;--> statement-breakpoint
DROP TABLE IF EXISTS `delivery_lines`;--> statement-breakpoint
DROP TABLE IF EXISTS `job_work_lot_orders`;--> statement-breakpoint
DELETE FROM `job_work_lots`;--> statement-breakpoint
DELETE FROM `operation_records`;--> statement-breakpoint
DELETE FROM `challan_drafts`;--> statement-breakpoint
DELETE FROM `operation_sequences`;--> statement-breakpoint
DELETE FROM `stock_operations` WHERE `scope` IN ('order_create', 'job_work.save', 'challan.save');--> statement-breakpoint
DROP TABLE IF EXISTS `order_line_progress`;--> statement-breakpoint
DROP TABLE IF EXISTS `order_lines`;--> statement-breakpoint
DROP TABLE IF EXISTS `order_sequences`;--> statement-breakpoint
DROP TABLE IF EXISTS `orders`;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `order_numbering` (
	`company_id` varchar(36) PRIMARY KEY,
	`prefix` varchar(24) NOT NULL DEFAULT 'ORD',
	`suffix` varchar(24) NOT NULL DEFAULT '',
	`reset_on_financial_year` int NOT NULL DEFAULT 0,
	`updated_at` varchar(24) NOT NULL,
	CONSTRAINT `order_numbering_company_id_companies_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `orders` (
	`id` varchar(36) PRIMARY KEY,
	`company_id` varchar(36) NOT NULL,
	`order_no` varchar(80) NOT NULL,
	`number` int NOT NULL,
	`date` varchar(10) NOT NULL,
	`due_date` varchar(10),
	`party_id` varchar(36) NOT NULL,
	`delivery_location_id` varchar(36),
	`delivery_location_address` text,
	`denier` varchar(60) NOT NULL,
	`color_id` varchar(36),
	`job_worker_id` varchar(36),
	`target_kg` double,
	`target_cones` bigint,
	`notes` varchar(1000),
	`status` varchar(16) NOT NULL,
	`status_reason` varchar(1000),
	`status_changed_at` varchar(24),
	`finished_by` varchar(36),
	`revision` bigint NOT NULL DEFAULT 1,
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
	`created_by` varchar(36) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24),
	INDEX `idx_orders_company_date_id` (`company_id`,`deleted_at`,`date`,`id`),
	INDEX `idx_orders_company_status_date` (`company_id`,`deleted_at`,`status`,`date`,`id`),
	INDEX `idx_orders_company_party_date` (`company_id`,`deleted_at`,`party_id`,`date`,`id`),
	INDEX `idx_orders_company_number` (`company_id`,`deleted_at`,`number`,`date`,`id`),
	INDEX `idx_orders_company_due_date` (`company_id`,`deleted_at`,`due_date`,`date`,`id`),
	INDEX `idx_orders_company_order_no` (`company_id`,`order_no`),
	INDEX `idx_orders_denier_color` (`company_id`,`deleted_at`,`denier`,`color_id`),
	INDEX `idx_orders_company_finished_by` (`company_id`,`finished_by`),
	INDEX `idx_orders_company_needs` (`company_id`,`deleted_at`,`status`,`need_to_send`,`need_at_worker`,`need_ready`),
	INDEX `idx_orders_company_stage` (`company_id`,`deleted_at`,`stage`),
	CONSTRAINT `orders_company_id_companies_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`),
	CONSTRAINT `orders_party_id_parties_id_fkey` FOREIGN KEY (`party_id`) REFERENCES `parties`(`id`),
	CONSTRAINT `orders_color_id_colors_id_fkey` FOREIGN KEY (`color_id`) REFERENCES `colors`(`id`),
	CONSTRAINT `orders_job_worker_id_parties_id_fkey` FOREIGN KEY (`job_worker_id`) REFERENCES `parties`(`id`)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `job_work_lot_orders` (
	`lot_id` varchar(36) NOT NULL,
	`order_id` varchar(36) NOT NULL,
	`cones` int,
	`position` int NOT NULL,
	CONSTRAINT `PRIMARY` PRIMARY KEY(`lot_id`,`position`),
	INDEX `idx_jw_lot_orders_order` (`order_id`)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `delivery_lines` (
	`id` varchar(36) PRIMARY KEY,
	`record_id` varchar(36) NOT NULL,
	`company_id` varchar(36) NOT NULL,
	`order_id` varchar(36),
	`lot_id` varchar(36),
	`cones` int,
	`net_kg` double NOT NULL,
	`deleted_at` varchar(24),
	INDEX `idx_delivery_lines_record` (`record_id`),
	INDEX `idx_delivery_lines_order` (`company_id`,`deleted_at`,`order_id`),
	INDEX `idx_delivery_lines_lot` (`company_id`,`deleted_at`,`lot_id`)
);
