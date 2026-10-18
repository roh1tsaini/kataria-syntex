CREATE TABLE `batches` (
	`id` text(36) PRIMARY KEY,
	`lot_no` text(40),
	`company_id` text(36) NOT NULL,
	`owner_id` text(36) NOT NULL,
	`owner_type` text(10) NOT NULL,
	`holder_id` text(36) NOT NULL,
	`holder_type` text(10) NOT NULL,
	`stage` text(12) NOT NULL,
	`denier` text(60),
	`color_id` text(36),
	`cones` integer,
	`kg` real NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	CONSTRAINT `fk_batches_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`)
);
--> statement-breakpoint
CREATE TABLE `companies` (
	`id` text(36) PRIMARY KEY,
	`name` text(120) NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text
);
--> statement-breakpoint
CREATE TABLE `history` (
	`id` text(36) PRIMARY KEY,
	`entity` text(24) NOT NULL,
	`record_id` text(36) NOT NULL,
	`version` integer NOT NULL,
	`kind` text(10) NOT NULL,
	`data` text NOT NULL,
	`user_id` text(36) NOT NULL,
	`at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `parties` (
	`id` text(36) PRIMARY KEY,
	`name` text(120) NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text
);
--> statement-breakpoint
CREATE TABLE `qualities` (
	`id` text(36) PRIMARY KEY,
	`name` text(60) NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text
);
--> statement-breakpoint
CREATE TABLE `raw_entries` (
	`id` text(36) PRIMARY KEY,
	`batch_id` text(36) NOT NULL,
	`date` text(10) NOT NULL,
	`supplier_id` text(36) NOT NULL,
	`gross_kg` real,
	`supplier_challan_no` text(60),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	CONSTRAINT `fk_raw_entries_batch_id_batches_id_fk` FOREIGN KEY (`batch_id`) REFERENCES `batches`(`id`),
	CONSTRAINT `fk_raw_entries_supplier_id_parties_id_fk` FOREIGN KEY (`supplier_id`) REFERENCES `parties`(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_batches_company` ON `batches` (`company_id`);--> statement-breakpoint
CREATE INDEX `idx_batches_owner` ON `batches` (`owner_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_history_record` ON `history` (`entity`,`record_id`,`version`);--> statement-breakpoint
CREATE INDEX `idx_raw_entries_batch` ON `raw_entries` (`batch_id`);--> statement-breakpoint
CREATE INDEX `idx_raw_entries_supplier` ON `raw_entries` (`supplier_id`);--> statement-breakpoint
CREATE INDEX `idx_raw_entries_date` ON `raw_entries` (`date`);