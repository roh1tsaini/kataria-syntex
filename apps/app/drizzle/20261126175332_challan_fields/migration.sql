CREATE TABLE `operation_series_settings` (
	`company_id` varchar(36) NOT NULL,
	`series` varchar(16) NOT NULL,
	`reset_on_financial_year` int NOT NULL DEFAULT 0,
	`updated_at` varchar(24) NOT NULL,
	CONSTRAINT PRIMARY KEY(`company_id`,`series`)
);--> statement-breakpoint
ALTER TABLE `shared_document_links` DROP FOREIGN KEY `shared_document_links_job_send_id_job_sends_id_fkey`;--> statement-breakpoint
ALTER TABLE `shared_document_links` MODIFY COLUMN `job_send_id` varchar(36);--> statement-breakpoint
ALTER TABLE `shared_document_links` ADD CONSTRAINT `shared_document_links_job_send_id_job_sends_id_fkey` FOREIGN KEY (`job_send_id`) REFERENCES `job_sends`(`id`);--> statement-breakpoint
ALTER TABLE `shared_document_links` ADD `challan_id` varchar(36);--> statement-breakpoint
CREATE INDEX `idx_shared_document_links_challan` ON `shared_document_links` (`challan_id`);--> statement-breakpoint
ALTER TABLE `shared_document_links` ADD CONSTRAINT `shared_document_links_challan_id_operation_records_id_fkey` FOREIGN KEY (`challan_id`) REFERENCES `operation_records`(`id`);
