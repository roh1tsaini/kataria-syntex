CREATE TABLE `colors` (
	`id` varchar(36) PRIMARY KEY,
	`name` varchar(120) NOT NULL,
	`code` varchar(40),
	`party_id` varchar(36),
	`notes` text,
	`is_dark` int NOT NULL DEFAULT 0,
	`recipes` longtext NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);
--> statement-breakpoint
CREATE TABLE `job_workers` (
	`party_id` varchar(36) PRIMARY KEY,
	`capacity_cones` int,
	`alert_days` int,
	`kg_basis` varchar(20) NOT NULL DEFAULT 'unknown'
);
--> statement-breakpoint
CREATE TABLE `locations` (
	`id` varchar(36) PRIMARY KEY,
	`party_id` varchar(36) NOT NULL,
	`name` varchar(120) NOT NULL,
	`address` text NOT NULL,
	`is_default` int NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE `tare_items` (
	`id` varchar(36) PRIMARY KEY,
	`name` varchar(120) NOT NULL,
	`type` varchar(8) NOT NULL,
	`grams` double,
	`active` int NOT NULL DEFAULT 1,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);
--> statement-breakpoint
ALTER TABLE `companies` ADD `address` text;--> statement-breakpoint
ALTER TABLE `companies` ADD `gstin` varchar(15);--> statement-breakpoint
ALTER TABLE `companies` ADD `pan` varchar(10);--> statement-breakpoint
ALTER TABLE `companies` ADD `mobile` varchar(24);--> statement-breakpoint
ALTER TABLE `companies` ADD `terms` text;--> statement-breakpoint
ALTER TABLE `parties` ADD `address` text;--> statement-breakpoint
ALTER TABLE `parties` ADD `gstin` varchar(15);--> statement-breakpoint
ALTER TABLE `parties` ADD `mobile` varchar(24);--> statement-breakpoint
CREATE INDEX `idx_colors_party` ON `colors` (`party_id`);--> statement-breakpoint
CREATE INDEX `idx_locations_party` ON `locations` (`party_id`);--> statement-breakpoint
ALTER TABLE `colors` ADD CONSTRAINT `colors_party_id_parties_id_fkey` FOREIGN KEY (`party_id`) REFERENCES `parties`(`id`);--> statement-breakpoint
ALTER TABLE `job_workers` ADD CONSTRAINT `job_workers_party_id_parties_id_fkey` FOREIGN KEY (`party_id`) REFERENCES `parties`(`id`);--> statement-breakpoint
ALTER TABLE `locations` ADD CONSTRAINT `locations_party_id_parties_id_fkey` FOREIGN KEY (`party_id`) REFERENCES `parties`(`id`);
--> statement-breakpoint
INSERT INTO `parties` (`id`, `name`, `tags`, `created_at`, `updated_at`) VALUES ('00000000-0000-4000-8000-000000000001', 'in-house', '["job worker"]', '2026-10-28T00:00:00.000Z', '2026-10-28T00:00:00.000Z');
--> statement-breakpoint
INSERT INTO `job_workers` (`party_id`, `kg_basis`) VALUES ('00000000-0000-4000-8000-000000000001', 'unknown');
--> statement-breakpoint
INSERT INTO `history` (`id`, `entity`, `record_id`, `version`, `kind`, `data`, `user_id`, `at`) VALUES ('00000000-0000-4000-8000-000000000002', 'party', '00000000-0000-4000-8000-000000000001', 1, 'create', '{"kind":"party","name":"in-house","tags":["job worker"],"jobWorker":{"capacityCones":null,"alertDays":null,"kgBasis":"unknown"}}', 'system', '2026-10-28T00:00:00.000Z');
