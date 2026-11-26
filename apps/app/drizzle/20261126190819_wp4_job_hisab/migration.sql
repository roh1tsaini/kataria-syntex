ALTER TABLE `worker_return_outputs` ADD `gain_kg` double;--> statement-breakpoint
CREATE TABLE `worker_monthly_settlements` (
	`id` varchar(36) NOT NULL,
	`company_id` varchar(36) NOT NULL,
	`worker_id` varchar(36) NOT NULL,
	`month` varchar(7) NOT NULL,
	`quality` varchar(60) NOT NULL,
	`color_id` varchar(36),
	`kind` varchar(16) NOT NULL,
	`kg` double NOT NULL,
	`notes` varchar(1000),
	`status` varchar(16) NOT NULL DEFAULT 'active',
	`revision` int NOT NULL DEFAULT 1,
	`created_by` varchar(36) NOT NULL,
	`updated_by` varchar(36) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	CONSTRAINT `worker_monthly_settlements_id` PRIMARY KEY(`id`)
);--> statement-breakpoint
CREATE INDEX `idx_worker_monthly_settlements_scope` ON `worker_monthly_settlements` (`company_id`,`worker_id`,`month`,`id`);--> statement-breakpoint
CREATE INDEX `idx_worker_monthly_settlements_quality` ON `worker_monthly_settlements` (`company_id`,`worker_id`,`quality`,`month`);--> statement-breakpoint
CREATE TABLE `worker_monthly_settlement_events` (
	`id` varchar(36) NOT NULL,
	`company_id` varchar(36) NOT NULL,
	`worker_id` varchar(36) NOT NULL,
	`settlement_id` varchar(36) NOT NULL,
	`month` varchar(7) NOT NULL,
	`quality` varchar(60) NOT NULL,
	`kind` varchar(16) NOT NULL,
	`settlement_kind` varchar(16) NOT NULL,
	`kg` double NOT NULL,
	`notes` varchar(1000),
	`user_id` varchar(36) NOT NULL,
	`operation_id` varchar(36) NOT NULL,
	`at` varchar(24) NOT NULL,
	CONSTRAINT `worker_monthly_settlement_events_id` PRIMARY KEY(`id`)
);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_worker_monthly_settlement_op` ON `worker_monthly_settlement_events` (`user_id`,`operation_id`);--> statement-breakpoint
CREATE INDEX `idx_worker_monthly_settlement_events_scope` ON `worker_monthly_settlement_events` (`company_id`,`worker_id`,`month`,`at`,`id`);--> statement-breakpoint
CREATE TABLE `worker_monthly_hisab` (
	`id` varchar(36) NOT NULL,
	`company_id` varchar(36) NOT NULL,
	`worker_id` varchar(36) NOT NULL,
	`month` varchar(7) NOT NULL,
	`dyer_report_no` varchar(80),
	`dyer_invoice_nos` varchar(400),
	`dyer_opening_kg` double,
	`dyer_out_kg` double,
	`dyer_returned_kg` double,
	`dyer_oil_kg` double,
	`dyer_gain_kg` double,
	`dyer_shortage_kg` double,
	`dyer_closing_kg` double,
	`notes` varchar(1000),
	`quality_figures` longtext NOT NULL,
	`updated_by` varchar(36) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	CONSTRAINT `worker_monthly_hisab_id` PRIMARY KEY(`id`)
);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_worker_monthly_hisab_scope` ON `worker_monthly_hisab` (`company_id`,`worker_id`,`month`);
