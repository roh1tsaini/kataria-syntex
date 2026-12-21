DELETE FROM `color_recipes`;--> statement-breakpoint
DROP TABLE `owner_authenticators`;--> statement-breakpoint
DROP INDEX `idx_color_recipes_deleted_name` ON `color_recipes`;--> statement-breakpoint
ALTER TABLE `color_recipes` ADD `denier` varchar(60) NOT NULL;--> statement-breakpoint
ALTER TABLE `color_recipes` ADD `color_id` varchar(36) NOT NULL;--> statement-breakpoint
ALTER TABLE `color_recipes` ADD `note` varchar(1000) NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_color_recipes_deleted_denier_color` ON `color_recipes` (`deleted_at`,`denier`,`color_id`);--> statement-breakpoint
ALTER TABLE `color_recipes` ADD CONSTRAINT `color_recipes_color_id_colors_id_fkey` FOREIGN KEY (`color_id`) REFERENCES `colors`(`id`);--> statement-breakpoint
ALTER TABLE `color_recipes` DROP COLUMN `color_name`;--> statement-breakpoint
ALTER TABLE `parties` DROP COLUMN `booking_station`;--> statement-breakpoint
ALTER TABLE `parties` DROP COLUMN `godown_address`;--> statement-breakpoint
ALTER TABLE `parties` DROP COLUMN `distance_km`;