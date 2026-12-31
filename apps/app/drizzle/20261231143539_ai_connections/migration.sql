CREATE TABLE IF NOT EXISTS `ai_connections` (
	`id` varchar(36) PRIMARY KEY,
	`name` varchar(60) NOT NULL,
	`created_by` varchar(120) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`off_at` varchar(24),
	`code_hash` varchar(64),
	`code_expires_at` varchar(24),
	`grant_hash` varchar(64),
	`grant_data` text,
	`client_hash` varchar(64),
	`client_name` varchar(80),
	`connected_at` varchar(24),
	`access_hash` varchar(64),
	`access_expires_at` varchar(24),
	`refresh_hash` varchar(64),
	`used_refresh_hash` varchar(64),
	`refreshed_at` varchar(24),
	`last_used_at` varchar(24),
	CONSTRAINT `idx_ai_connections_code` UNIQUE INDEX(`code_hash`),
	CONSTRAINT `idx_ai_connections_grant` UNIQUE INDEX(`grant_hash`),
	CONSTRAINT `idx_ai_connections_access` UNIQUE INDEX(`access_hash`),
	CONSTRAINT `idx_ai_connections_refresh` UNIQUE INDEX(`refresh_hash`),
	CONSTRAINT `idx_ai_connections_used_refresh` UNIQUE INDEX(`used_refresh_hash`)
);
--> statement-breakpoint
ALTER TABLE `colors` ADD `created_by` varchar(120);--> statement-breakpoint
ALTER TABLE `colors` ADD `updated_by` varchar(120);--> statement-breakpoint
ALTER TABLE `companies` ADD `created_by` varchar(120);--> statement-breakpoint
ALTER TABLE `companies` ADD `updated_by` varchar(120);--> statement-breakpoint
ALTER TABLE `parties` ADD `created_by` varchar(120);--> statement-breakpoint
ALTER TABLE `parties` ADD `updated_by` varchar(120);--> statement-breakpoint
ALTER TABLE `qualities` ADD `created_by` varchar(120);--> statement-breakpoint
ALTER TABLE `qualities` ADD `updated_by` varchar(120);--> statement-breakpoint
ALTER TABLE `tare_items` ADD `created_by` varchar(120);--> statement-breakpoint
ALTER TABLE `tare_items` ADD `updated_by` varchar(120);