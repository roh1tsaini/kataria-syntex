CREATE TABLE `job_receipts` (
	`id` varchar(36) PRIMARY KEY,
	`send_id` varchar(36) NOT NULL,
	`request_hash` varchar(64) NOT NULL,
	`date` varchar(10) NOT NULL,
	`data` longtext NOT NULL,
	`user_id` varchar(36) NOT NULL,
	`created_at` varchar(24) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `job_sends` (
	`id` varchar(36) PRIMARY KEY,
	`company_id` varchar(36) NOT NULL,
	`worker_id` varchar(36) NOT NULL,
	`source_batch_id` varchar(36) NOT NULL,
	`number` varchar(16) NOT NULL,
	`request_hash` varchar(64) NOT NULL,
	`date` varchar(10) NOT NULL,
	`data` longtext NOT NULL,
	`user_id` varchar(36) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	CONSTRAINT `idx_job_number` UNIQUE INDEX(`company_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `job_sequences` (
	`company_id` varchar(36) PRIMARY KEY,
	`next_number` int NOT NULL
);
--> statement-breakpoint
CREATE TABLE `movements` (
	`id` varchar(36) PRIMARY KEY,
	`from_batch_id` varchar(36) NOT NULL,
	`to_batch_id` varchar(36) NOT NULL,
	`entry_id` varchar(36) NOT NULL,
	`type` varchar(12) NOT NULL,
	`kg` double NOT NULL,
	`stock_kg` double NOT NULL,
	`cones` int,
	`user_id` varchar(36) NOT NULL,
	`at` varchar(24) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `batches` ADD `allocated_kg` double DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `batches` ADD `weight_supplied` int DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_job_receipt_send` ON `job_receipts` (`send_id`);--> statement-breakpoint
CREATE INDEX `idx_job_company_date` ON `job_sends` (`company_id`,`date`);--> statement-breakpoint
CREATE INDEX `idx_job_source` ON `job_sends` (`source_batch_id`);--> statement-breakpoint
CREATE INDEX `idx_job_worker` ON `job_sends` (`worker_id`);--> statement-breakpoint
CREATE INDEX `idx_movement_source` ON `movements` (`from_batch_id`);--> statement-breakpoint
CREATE INDEX `idx_movement_target` ON `movements` (`to_batch_id`);--> statement-breakpoint
CREATE INDEX `idx_movement_entry` ON `movements` (`entry_id`);--> statement-breakpoint
ALTER TABLE `job_receipts` ADD CONSTRAINT `job_receipts_send_id_job_sends_id_fkey` FOREIGN KEY (`send_id`) REFERENCES `job_sends`(`id`);--> statement-breakpoint
ALTER TABLE `job_sends` ADD CONSTRAINT `job_sends_company_id_companies_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`);--> statement-breakpoint
ALTER TABLE `job_sends` ADD CONSTRAINT `job_sends_worker_id_parties_id_fkey` FOREIGN KEY (`worker_id`) REFERENCES `parties`(`id`);--> statement-breakpoint
ALTER TABLE `job_sends` ADD CONSTRAINT `job_sends_source_batch_id_batches_id_fkey` FOREIGN KEY (`source_batch_id`) REFERENCES `batches`(`id`);--> statement-breakpoint
ALTER TABLE `job_sequences` ADD CONSTRAINT `job_sequences_company_id_companies_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`);--> statement-breakpoint
ALTER TABLE `movements` ADD CONSTRAINT `movements_from_batch_id_batches_id_fkey` FOREIGN KEY (`from_batch_id`) REFERENCES `batches`(`id`);--> statement-breakpoint
ALTER TABLE `movements` ADD CONSTRAINT `movements_to_batch_id_batches_id_fkey` FOREIGN KEY (`to_batch_id`) REFERENCES `batches`(`id`);