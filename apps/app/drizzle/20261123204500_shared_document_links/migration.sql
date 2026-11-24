CREATE TABLE `shared_document_links` (
	`id` varchar(36) PRIMARY KEY,
	`company_id` varchar(36) NOT NULL,
	`job_send_id` varchar(36) NOT NULL,
	`code` varchar(43) NOT NULL,
	`created_by` varchar(36) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`revoked_at` varchar(24),
	`revoked_by` varchar(36),
	CONSTRAINT `uq_shared_document_links_code` UNIQUE INDEX(`code`)
);
--> statement-breakpoint
CREATE INDEX `idx_shared_document_links_send` ON `shared_document_links` (`job_send_id`);--> statement-breakpoint
ALTER TABLE `shared_document_links` ADD CONSTRAINT `shared_document_links_company_id_companies_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`);--> statement-breakpoint
ALTER TABLE `shared_document_links` ADD CONSTRAINT `shared_document_links_job_send_id_job_sends_id_fkey` FOREIGN KEY (`job_send_id`) REFERENCES `job_sends`(`id`);
