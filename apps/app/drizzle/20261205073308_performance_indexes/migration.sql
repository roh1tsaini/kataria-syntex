CREATE INDEX `idx_companies_active_name` ON `companies` (`deleted_at`,`name`);--> statement-breakpoint
CREATE INDEX `idx_qualities_active_name` ON `qualities` (`deleted_at`,`name`);--> statement-breakpoint
CREATE INDEX `idx_raw_entries_active_order` ON `raw_entries` (`deleted_at`,`date`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `idx_tare_items_active_name` ON `tare_items` (`deleted_at`,`name`);