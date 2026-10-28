CREATE TABLE `app_settings` (
	`key` varchar(80) PRIMARY KEY,
	`value` varchar(200) NOT NULL,
	`updated_at` varchar(24) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `batches` (
	`id` varchar(36) PRIMARY KEY,
	`lot_no` varchar(40),
	`company_id` varchar(36) NOT NULL,
	`owner_id` varchar(36) NOT NULL,
	`owner_type` varchar(10) NOT NULL,
	`holder_id` varchar(36) NOT NULL,
	`holder_type` varchar(10) NOT NULL,
	`stage` varchar(12) NOT NULL,
	`denier` varchar(60),
	`color_id` varchar(36),
	`cones` int,
	`kg` double NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);
--> statement-breakpoint
CREATE TABLE `companies` (
	`id` varchar(36) PRIMARY KEY,
	`name` varchar(120) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);
--> statement-breakpoint
CREATE TABLE `devices` (
	`id` varchar(36) PRIMARY KEY,
	`user_id` varchar(36) NOT NULL,
	`label` varchar(100) NOT NULL,
	`platform` varchar(10) NOT NULL,
	`user_agent` text,
	`created_at` varchar(24) NOT NULL,
	`last_seen_at` varchar(24) NOT NULL,
	`revoked_at` varchar(24)
);
--> statement-breakpoint
CREATE TABLE `history` (
	`id` varchar(36) PRIMARY KEY,
	`entity` varchar(24) NOT NULL,
	`record_id` varchar(36) NOT NULL,
	`version` int NOT NULL,
	`kind` varchar(10) NOT NULL,
	`data` longtext NOT NULL,
	`user_id` varchar(36) NOT NULL,
	`at` varchar(24) NOT NULL,
	CONSTRAINT `idx_history_record` UNIQUE INDEX(`entity`,`record_id`,`version`)
);
--> statement-breakpoint
CREATE TABLE `otp_codes` (
	`id` varchar(36) PRIMARY KEY,
	`identifier` varchar(200) NOT NULL,
	`code` varchar(64) NOT NULL,
	`attempts` int NOT NULL DEFAULT 0,
	`expires_at` varchar(24) NOT NULL,
	`verified_at` varchar(24),
	`consumed_at` varchar(24),
	`created_at` varchar(24) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `parties` (
	`id` varchar(36) PRIMARY KEY,
	`name` varchar(120) NOT NULL,
	`tags` text NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);
--> statement-breakpoint
CREATE TABLE `qr_logins` (
	`id` varchar(36) PRIMARY KEY,
	`code` varchar(64) NOT NULL,
	`claim_secret_hash` varchar(64) NOT NULL DEFAULT '',
	`device_label` varchar(100) NOT NULL DEFAULT '',
	`status` varchar(10) NOT NULL DEFAULT 'pending',
	`identifier` varchar(200),
	`granted_to` varchar(36),
	`approved_by` varchar(36),
	`approved_at` varchar(24),
	`claimed_at` varchar(24),
	`expires_at` varchar(24) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	CONSTRAINT `code_unique` UNIQUE INDEX(`code`)
);
--> statement-breakpoint
CREATE TABLE `qualities` (
	`id` varchar(36) PRIMARY KEY,
	`name` varchar(60) NOT NULL,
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
CREATE TABLE `raw_entries` (
	`id` varchar(36) PRIMARY KEY,
	`batch_id` varchar(36) NOT NULL,
	`date` varchar(10) NOT NULL,
	`supplier_id` varchar(36) NOT NULL,
	`gross_kg` double,
	`supplier_challan_no` varchar(60),
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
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
CREATE TABLE `users` (
	`id` varchar(36) PRIMARY KEY,
	`phone` varchar(20),
	`email` varchar(200),
	`name` varchar(100) NOT NULL,
	`password_hash` varchar(200) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	CONSTRAINT `idx_users_phone` UNIQUE INDEX(`phone`),
	CONSTRAINT `idx_users_email` UNIQUE INDEX(`email`)
);
--> statement-breakpoint
CREATE INDEX `idx_batches_company` ON `batches` (`company_id`);--> statement-breakpoint
CREATE INDEX `idx_batches_owner` ON `batches` (`owner_id`);--> statement-breakpoint
CREATE INDEX `idx_devices_user` ON `devices` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_otp_identifier` ON `otp_codes` (`identifier`);--> statement-breakpoint
CREATE INDEX `idx_raw_entries_batch` ON `raw_entries` (`batch_id`);--> statement-breakpoint
CREATE INDEX `idx_raw_entries_supplier` ON `raw_entries` (`supplier_id`);--> statement-breakpoint
CREATE INDEX `idx_raw_entries_date` ON `raw_entries` (`date`);--> statement-breakpoint
CREATE INDEX `idx_sessions_device` ON `sessions` (`device_id`);--> statement-breakpoint
ALTER TABLE `batches` ADD CONSTRAINT `batches_company_id_companies_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`);--> statement-breakpoint
ALTER TABLE `devices` ADD CONSTRAINT `devices_user_id_users_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`);--> statement-breakpoint
ALTER TABLE `qr_logins` ADD CONSTRAINT `qr_logins_granted_to_users_id_fkey` FOREIGN KEY (`granted_to`) REFERENCES `users`(`id`);--> statement-breakpoint
ALTER TABLE `qr_logins` ADD CONSTRAINT `qr_logins_approved_by_users_id_fkey` FOREIGN KEY (`approved_by`) REFERENCES `users`(`id`);--> statement-breakpoint
ALTER TABLE `raw_entries` ADD CONSTRAINT `raw_entries_batch_id_batches_id_fkey` FOREIGN KEY (`batch_id`) REFERENCES `batches`(`id`);--> statement-breakpoint
ALTER TABLE `raw_entries` ADD CONSTRAINT `raw_entries_supplier_id_parties_id_fkey` FOREIGN KEY (`supplier_id`) REFERENCES `parties`(`id`);--> statement-breakpoint
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_device_id_devices_id_fkey` FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`);