CREATE TABLE `app_settings` (
	`key` varchar(80) PRIMARY KEY,
	`value` varchar(200) NOT NULL,
	`updated_at` varchar(24) NOT NULL
);
--> statement-breakpoint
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
CREATE TABLE `change_history` (
	`id` varchar(36) PRIMARY KEY,
	`at` varchar(24) NOT NULL,
	`actor_id` varchar(36) NOT NULL,
	`actor_name` varchar(120) NOT NULL,
	`area` varchar(16) NOT NULL,
	`action` varchar(10) NOT NULL,
	`entity_id` varchar(36) NOT NULL,
	`title` varchar(200) NOT NULL,
	`company_id` varchar(36),
	`changes` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `color_recipes` (
	`id` varchar(36) PRIMARY KEY,
	`quality_id` varchar(36) NOT NULL,
	`color_id` varchar(36) NOT NULL,
	`note` varchar(1000) NOT NULL,
	`swatch_hex` varchar(7),
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);
--> statement-breakpoint
CREATE TABLE `colors` (
	`id` varchar(36) PRIMARY KEY,
	`name` varchar(120) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);
--> statement-breakpoint
CREATE TABLE `companies` (
	`id` varchar(36) PRIMARY KEY,
	`name` varchar(120) NOT NULL,
	`address` text,
	`gstin` varchar(15),
	`pan` varchar(10),
	`phones` text,
	`email` varchar(254),
	`website` varchar(254),
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);
--> statement-breakpoint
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
CREATE TABLE `devices` (
	`id` varchar(36) PRIMARY KEY,
	`user_id` varchar(36) NOT NULL,
	`installation_id` varchar(64),
	`label` varchar(100) NOT NULL,
	`platform` varchar(10) NOT NULL,
	`user_agent` text,
	`created_at` varchar(24) NOT NULL,
	`last_seen_at` varchar(24) NOT NULL,
	`revoked_at` varchar(24),
	CONSTRAINT `idx_devices_user_installation` UNIQUE INDEX(`user_id`,`installation_id`)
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
CREATE TABLE `locations` (
	`id` varchar(36) PRIMARY KEY,
	`party_id` varchar(36) NOT NULL,
	`address` text NOT NULL,
	`position` int NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE `login_codes` (
	`id` varchar(36) PRIMARY KEY,
	`user_id` varchar(36),
	`auth_version` int,
	`identifier_hash` varchar(64) NOT NULL,
	`budget_key` varchar(64) NOT NULL,
	`claim_secret_hash` varchar(64) NOT NULL,
	`installation_id` varchar(64) NOT NULL,
	`device_label` varchar(100) NOT NULL,
	`otp_hash` varchar(64) NOT NULL,
	`attempts` int NOT NULL DEFAULT 0,
	`created_at` varchar(24) NOT NULL,
	`expires_at` varchar(24) NOT NULL,
	`consumed_at` varchar(24)
);
--> statement-breakpoint
CREATE TABLE `operation_records` (
	`id` varchar(36) PRIMARY KEY,
	`kind` varchar(24) NOT NULL,
	`company_id` varchar(36) NOT NULL,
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
CREATE TABLE `operation_series_settings` (
	`company_id` varchar(36) NOT NULL,
	`series` varchar(16) NOT NULL,
	`reset_on_financial_year` int NOT NULL DEFAULT 0,
	`label` varchar(80),
	`challan_type` varchar(24),
	`prefix` varchar(24),
	`suffix` varchar(24),
	`terms` text,
	`updated_at` varchar(24) NOT NULL,
	CONSTRAINT PRIMARY KEY(`company_id`,`series`)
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
CREATE TABLE `order_lines` (
	`id` varchar(36) PRIMARY KEY,
	`order_id` varchar(36) NOT NULL,
	`position` int NOT NULL,
	`denier` varchar(60) NOT NULL,
	`color_id` varchar(36),
	`job_worker_id` varchar(36),
	`target_kg` double,
	`target_cones` bigint,
	`status` varchar(16) NOT NULL,
	`status_reason` varchar(1000),
	`status_changed_at` varchar(24),
	`finished_by` varchar(36),
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `order_sequences` (
	`company_id` varchar(36) PRIMARY KEY,
	`next_number` int NOT NULL
);
--> statement-breakpoint
CREATE TABLE `orders` (
	`id` varchar(36) PRIMARY KEY,
	`company_id` varchar(36) NOT NULL,
	`number` int NOT NULL,
	`date` varchar(10) NOT NULL,
	`due_date` varchar(10),
	`party_id` varchar(36) NOT NULL,
	`delivery_location_id` varchar(36),
	`delivery_location_address` text,
	`notes` varchar(1000),
	`status` varchar(16) NOT NULL,
	`status_reason` varchar(1000),
	`status_changed_at` varchar(24),
	`revision` bigint NOT NULL DEFAULT 1,
	`created_by` varchar(36) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24),
	CONSTRAINT `uq_orders_company_number` UNIQUE INDEX(`company_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `parties` (
	`id` varchar(36) PRIMARY KEY,
	`name` varchar(120) NOT NULL,
	`gstin` varchar(15),
	`mobile` varchar(24),
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);
--> statement-breakpoint
CREATE TABLE `qr_logins` (
	`id` varchar(36) PRIMARY KEY,
	`code` varchar(64) NOT NULL,
	`claim_secret_hash` varchar(64) NOT NULL,
	`device_label` varchar(100) NOT NULL,
	`device_platform` varchar(10) NOT NULL,
	`installation_id` varchar(64) NOT NULL,
	`device_user_agent` varchar(500),
	`status` varchar(10) NOT NULL DEFAULT 'pending',
	`approved_by` varchar(36),
	`approved_at` varchar(24),
	`approved_device_id` varchar(36),
	`approved_session_id` varchar(36),
	`approver_auth_version` int,
	`claimed_at` varchar(24),
	`expires_at` varchar(24) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	CONSTRAINT `code_unique` UNIQUE INDEX(`code`)
);
--> statement-breakpoint
CREATE TABLE `qualities` (
	`id` varchar(36) PRIMARY KEY,
	`name` varchar(120) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);
--> statement-breakpoint
CREATE TABLE `rate_limits` (
	`key` varchar(120) PRIMARY KEY,
	`count` int NOT NULL DEFAULT 0,
	`window_start` varchar(24) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` varchar(36) PRIMARY KEY,
	`device_id` varchar(36) NOT NULL,
	`token_hash` varchar(64) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`expires_at` varchar(24),
	`revoked_at` varchar(24),
	CONSTRAINT `idx_sessions_token_hash` UNIQUE INDEX(`token_hash`)
);
--> statement-breakpoint
CREATE TABLE `stock_operations` (
	`user_id` varchar(36) NOT NULL,
	`id` varchar(36) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`expires_at` varchar(24) NOT NULL,
	`scope` varchar(64) NOT NULL,
	`request_hash` varchar(64) NOT NULL,
	`state` varchar(16) NOT NULL,
	`result_version` int NOT NULL,
	`result` longtext,
	CONSTRAINT PRIMARY KEY(`user_id`,`id`)
);
--> statement-breakpoint
CREATE TABLE `tare_items` (
	`id` varchar(36) PRIMARY KEY,
	`name` varchar(120) NOT NULL,
	`weight_kg` double,
	`applies_to` varchar(8) NOT NULL DEFAULT 'cone',
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);
--> statement-breakpoint
CREATE TABLE `telegram_pending_actions` (
	`nonce` varchar(36) PRIMARY KEY,
	`source_update_id` varchar(20) NOT NULL,
	`actor_id` varchar(16) NOT NULL,
	`chat_id` varchar(17) NOT NULL,
	`action_kind` varchar(32) NOT NULL,
	`payload_json` text NOT NULL,
	`status` varchar(10) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`expires_at` varchar(24) NOT NULL,
	`consumed_at` varchar(24),
	`cancelled_at` varchar(24),
	CONSTRAINT `idx_telegram_pending_source_update` UNIQUE INDEX(`source_update_id`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` varchar(36) PRIMARY KEY,
	`phone` varchar(20),
	`email` varchar(200),
	`role` varchar(10) NOT NULL DEFAULT 'staff',
	`access` varchar(300) NOT NULL DEFAULT '',
	`name` varchar(100) NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'pending',
	`auth_version` int NOT NULL DEFAULT 1,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	CONSTRAINT `idx_users_phone` UNIQUE INDEX(`phone`),
	CONSTRAINT `idx_users_email` UNIQUE INDEX(`email`)
);
--> statement-breakpoint
CREATE INDEX `idx_challan_drafts_company` ON `challan_drafts` (`company_id`,`updated_at`,`id`);--> statement-breakpoint
CREATE INDEX `idx_change_history_at` ON `change_history` (`at`,`id`);--> statement-breakpoint
CREATE INDEX `idx_change_history_area` ON `change_history` (`area`,`at`,`id`);--> statement-breakpoint
CREATE INDEX `idx_color_recipes_deleted_quality_color` ON `color_recipes` (`deleted_at`,`quality_id`,`color_id`);--> statement-breakpoint
CREATE INDEX `idx_colors_active_name` ON `colors` (`deleted_at`,`name`);--> statement-breakpoint
CREATE INDEX `idx_companies_active_name` ON `companies` (`deleted_at`,`name`);--> statement-breakpoint
CREATE INDEX `idx_delivery_lines_record` ON `delivery_lines` (`record_id`);--> statement-breakpoint
CREATE INDEX `idx_delivery_lines_line` ON `delivery_lines` (`company_id`,`deleted_at`,`order_line_id`);--> statement-breakpoint
CREATE INDEX `idx_delivery_lines_order` ON `delivery_lines` (`company_id`,`deleted_at`,`order_id`);--> statement-breakpoint
CREATE INDEX `idx_delivery_lines_lot` ON `delivery_lines` (`company_id`,`deleted_at`,`lot_id`);--> statement-breakpoint
CREATE INDEX `idx_devices_user` ON `devices` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_jw_lot_orders_line` ON `job_work_lot_orders` (`order_line_id`);--> statement-breakpoint
CREATE INDEX `idx_jw_lot_orders_order` ON `job_work_lot_orders` (`order_id`);--> statement-breakpoint
CREATE INDEX `idx_jw_lots_company_date` ON `job_work_lots` (`company_id`,`deleted_at`,`date`,`id`);--> statement-breakpoint
CREATE INDEX `idx_jw_lots_record_pos` ON `job_work_lots` (`record_id`,`position`);--> statement-breakpoint
CREATE INDEX `idx_jw_lots_company_worker` ON `job_work_lots` (`company_id`,`deleted_at`,`job_worker_id`,`closed_at`);--> statement-breakpoint
CREATE INDEX `idx_jw_lots_company_lot_no` ON `job_work_lots` (`company_id`,`deleted_at`,`lot_no`);--> statement-breakpoint
CREATE INDEX `idx_jw_redyes_target` ON `job_work_redyes` (`target_lot_id`);--> statement-breakpoint
CREATE INDEX `idx_jw_returns_lot_date` ON `job_work_returns` (`lot_id`,`date`,`id`);--> statement-breakpoint
CREATE INDEX `idx_jw_returns_company_date` ON `job_work_returns` (`company_id`,`date`);--> statement-breakpoint
CREATE INDEX `idx_locations_party` ON `locations` (`party_id`);--> statement-breakpoint
CREATE INDEX `idx_login_codes_user` ON `login_codes` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_login_codes_expiry` ON `login_codes` (`expires_at`);--> statement-breakpoint
CREATE INDEX `idx_login_codes_budget` ON `login_codes` (`budget_key`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_operation_records_register` ON `operation_records` (`kind`,`company_id`,`deleted_at`,`date`,`id`);--> statement-breakpoint
CREATE INDEX `idx_operation_records_bin` ON `operation_records` (`deleted_at`,`id`);--> statement-breakpoint
CREATE INDEX `idx_olp_company_needs` ON `order_line_progress` (`company_id`,`need_to_send`,`need_at_worker`,`need_ready`);--> statement-breakpoint
CREATE INDEX `idx_olp_company_stage` ON `order_line_progress` (`company_id`,`stage`);--> statement-breakpoint
CREATE INDEX `idx_order_lines_order_pos` ON `order_lines` (`order_id`,`position`);--> statement-breakpoint
CREATE INDEX `idx_order_lines_denier_color` ON `order_lines` (`denier`,`color_id`);--> statement-breakpoint
CREATE INDEX `idx_orders_company_date_id` ON `orders` (`company_id`,`deleted_at`,`date`,`id`);--> statement-breakpoint
CREATE INDEX `idx_orders_company_status_date` ON `orders` (`company_id`,`deleted_at`,`status`,`date`,`id`);--> statement-breakpoint
CREATE INDEX `idx_orders_company_party_date` ON `orders` (`company_id`,`deleted_at`,`party_id`,`date`,`id`);--> statement-breakpoint
CREATE INDEX `idx_parties_active_name` ON `parties` (`deleted_at`,`name`);--> statement-breakpoint
CREATE INDEX `idx_qr_expiry` ON `qr_logins` (`expires_at`,`id`);--> statement-breakpoint
CREATE INDEX `idx_qualities_active_name` ON `qualities` (`deleted_at`,`name`);--> statement-breakpoint
CREATE INDEX `idx_rate_window` ON `rate_limits` (`window_start`,`key`);--> statement-breakpoint
CREATE INDEX `idx_sessions_device` ON `sessions` (`device_id`);--> statement-breakpoint
CREATE INDEX `idx_stock_operations_expiry` ON `stock_operations` (`expires_at`,`user_id`,`id`);--> statement-breakpoint
CREATE INDEX `idx_tare_items_name` ON `tare_items` (`deleted_at`,`name`);--> statement-breakpoint
CREATE INDEX `idx_telegram_pending_expiry` ON `telegram_pending_actions` (`expires_at`,`nonce`);--> statement-breakpoint
ALTER TABLE `color_recipes` ADD CONSTRAINT `color_recipes_quality_id_qualities_id_fkey` FOREIGN KEY (`quality_id`) REFERENCES `qualities`(`id`);--> statement-breakpoint
ALTER TABLE `color_recipes` ADD CONSTRAINT `color_recipes_color_id_colors_id_fkey` FOREIGN KEY (`color_id`) REFERENCES `colors`(`id`);--> statement-breakpoint
ALTER TABLE `devices` ADD CONSTRAINT `devices_user_id_users_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`);--> statement-breakpoint
ALTER TABLE `locations` ADD CONSTRAINT `locations_party_id_parties_id_fkey` FOREIGN KEY (`party_id`) REFERENCES `parties`(`id`);--> statement-breakpoint
ALTER TABLE `order_lines` ADD CONSTRAINT `order_lines_order_id_orders_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`);--> statement-breakpoint
ALTER TABLE `order_lines` ADD CONSTRAINT `order_lines_color_id_colors_id_fkey` FOREIGN KEY (`color_id`) REFERENCES `colors`(`id`);--> statement-breakpoint
ALTER TABLE `order_lines` ADD CONSTRAINT `order_lines_job_worker_id_parties_id_fkey` FOREIGN KEY (`job_worker_id`) REFERENCES `parties`(`id`);--> statement-breakpoint
ALTER TABLE `order_sequences` ADD CONSTRAINT `order_sequences_company_id_companies_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`);--> statement-breakpoint
ALTER TABLE `orders` ADD CONSTRAINT `orders_company_id_companies_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`);--> statement-breakpoint
ALTER TABLE `orders` ADD CONSTRAINT `orders_party_id_parties_id_fkey` FOREIGN KEY (`party_id`) REFERENCES `parties`(`id`);--> statement-breakpoint
ALTER TABLE `qr_logins` ADD CONSTRAINT `qr_logins_approved_by_users_id_fkey` FOREIGN KEY (`approved_by`) REFERENCES `users`(`id`);--> statement-breakpoint
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_device_id_devices_id_fkey` FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`);