CREATE INDEX `idx_parties_active_name` ON `parties` (`deleted_at`,`name`);--> statement-breakpoint
CREATE INDEX `idx_colors_active_name` ON `colors` (`deleted_at`,`name`);
