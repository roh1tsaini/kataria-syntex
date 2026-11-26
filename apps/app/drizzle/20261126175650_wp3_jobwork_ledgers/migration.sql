ALTER TABLE `job_sends` ADD `allowance_kg` double;--> statement-breakpoint
ALTER TABLE `worker_arrivals` ADD `worker_invoice_no` varchar(60);--> statement-breakpoint
CREATE TABLE `colour_program_entries` (
	`id` varchar(36) PRIMARY KEY,
	`company_id` varchar(36) NOT NULL,
	`date` varchar(10) NOT NULL,
	`send_id` varchar(36),
	`send_row_id` varchar(36),
	`worker_id` varchar(36),
	`denier` varchar(60),
	`color_id` varchar(36),
	`delivery_party_id` varchar(36),
	`broker_id` varchar(36),
	`planned_kg` double NOT NULL,
	`notes` varchar(500),
	`created_by` varchar(36) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);--> statement-breakpoint
CREATE INDEX `idx_colour_program_company_date_id` ON `colour_program_entries` (`company_id`,`date`,`id`);--> statement-breakpoint
CREATE INDEX `idx_colour_program_send` ON `colour_program_entries` (`send_id`);--> statement-breakpoint
CREATE INDEX `idx_colour_program_worker` ON `colour_program_entries` (`worker_id`);--> statement-breakpoint
CREATE INDEX `idx_colour_program_delivery_party` ON `colour_program_entries` (`delivery_party_id`);--> statement-breakpoint
CREATE TABLE `colour_program_deliveries` (
	`id` varchar(36) PRIMARY KEY,
	`company_id` varchar(36) NOT NULL,
	`entry_id` varchar(36) NOT NULL,
	`date` varchar(10) NOT NULL,
	`kg` double NOT NULL,
	`challan_no` varchar(60),
	`notes` varchar(500),
	`user_id` varchar(36) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);--> statement-breakpoint
CREATE INDEX `idx_colour_deliveries_entry_date` ON `colour_program_deliveries` (`entry_id`,`date`,`id`);--> statement-breakpoint
CREATE INDEX `idx_colour_deliveries_company_date` ON `colour_program_deliveries` (`company_id`,`date`);--> statement-breakpoint
ALTER TABLE `colour_program_deliveries` ADD CONSTRAINT `colour_program_deliveries_4PqngBwTDWdi_fkey` FOREIGN KEY (`entry_id`) REFERENCES `colour_program_entries`(`id`);--> statement-breakpoint
CREATE TABLE `worker_quality_openings` (
	`id` varchar(36) PRIMARY KEY,
	`company_id` varchar(36) NOT NULL,
	`worker_id` varchar(36) NOT NULL,
	`quality` varchar(60) NOT NULL,
	`opening_kg` double NOT NULL DEFAULT 0,
	`updated_by` varchar(36) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	CONSTRAINT `uq_worker_quality_openings_key` UNIQUE INDEX(`company_id`,`worker_id`,`quality`)
);
