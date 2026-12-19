CREATE TABLE `color_recipes` (
	`id` varchar(36) PRIMARY KEY,
	`color_name` varchar(120) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	`deleted_at` varchar(24)
);
--> statement-breakpoint
ALTER TABLE `colors` DROP FOREIGN KEY `colors_party_id_parties_id_fkey`;--> statement-breakpoint
DROP TABLE `dye_catalog`;--> statement-breakpoint
DROP INDEX `idx_colors_party` ON `colors`;--> statement-breakpoint
DROP INDEX `idx_tare_items_active_name` ON `tare_items`;--> statement-breakpoint
ALTER TABLE `qualities` MODIFY COLUMN `name` varchar(120) NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_color_recipes_deleted_name` ON `color_recipes` (`deleted_at`,`color_name`);--> statement-breakpoint
CREATE INDEX `idx_tare_items_name` ON `tare_items` (`deleted_at`,`name`);--> statement-breakpoint
ALTER TABLE `colors` DROP COLUMN `code`;--> statement-breakpoint
ALTER TABLE `colors` DROP COLUMN `party_id`;--> statement-breakpoint
ALTER TABLE `colors` DROP COLUMN `notes`;--> statement-breakpoint
ALTER TABLE `colors` DROP COLUMN `is_dark`;--> statement-breakpoint
ALTER TABLE `colors` DROP COLUMN `shade_system`;--> statement-breakpoint
ALTER TABLE `colors` DROP COLUMN `depth`;--> statement-breakpoint
ALTER TABLE `colors` DROP COLUMN `default_quality_id`;--> statement-breakpoint
ALTER TABLE `colors` DROP COLUMN `aliases`;--> statement-breakpoint
ALTER TABLE `colors` DROP COLUMN `recipes`;--> statement-breakpoint
ALTER TABLE `qualities` DROP COLUMN `family`;--> statement-breakpoint
ALTER TABLE `qualities` DROP COLUMN `denier_or_count`;--> statement-breakpoint
ALTER TABLE `qualities` DROP COLUMN `ply`;--> statement-breakpoint
ALTER TABLE `qualities` DROP COLUMN `quality_name`;--> statement-breakpoint
ALTER TABLE `qualities` DROP COLUMN `hsn_code`;--> statement-breakpoint
ALTER TABLE `qualities` DROP COLUMN `tube_color`;--> statement-breakpoint
ALTER TABLE `qualities` DROP COLUMN `aliases`;--> statement-breakpoint
ALTER TABLE `tare_items` DROP COLUMN `type`;--> statement-breakpoint
ALTER TABLE `tare_items` DROP COLUMN `material`;--> statement-breakpoint
ALTER TABLE `tare_items` DROP COLUMN `active`;