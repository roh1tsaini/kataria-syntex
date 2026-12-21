DELETE FROM `color_recipes`;--> statement-breakpoint
DELETE FROM `job_workers` WHERE `party_id` = '00000000-0000-4000-8000-000000000001'
  AND NOT EXISTS (SELECT 1 FROM `orders` WHERE `party_id` = '00000000-0000-4000-8000-000000000001');--> statement-breakpoint
DELETE FROM `parties` WHERE `id` = '00000000-0000-4000-8000-000000000001'
  AND NOT EXISTS (SELECT 1 FROM `locations` WHERE `party_id` = '00000000-0000-4000-8000-000000000001')
  AND NOT EXISTS (SELECT 1 FROM `orders` WHERE `party_id` = '00000000-0000-4000-8000-000000000001')
  AND NOT EXISTS (SELECT 1 FROM `job_workers` WHERE `party_id` = '00000000-0000-4000-8000-000000000001');--> statement-breakpoint
DROP INDEX `idx_color_recipes_deleted_denier_color` ON `color_recipes`;--> statement-breakpoint
ALTER TABLE `color_recipes` ADD `quality_id` varchar(36) NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_color_recipes_deleted_quality_color` ON `color_recipes` (`deleted_at`,`quality_id`,`color_id`);--> statement-breakpoint
ALTER TABLE `color_recipes` ADD CONSTRAINT `color_recipes_quality_id_qualities_id_fkey` FOREIGN KEY (`quality_id`) REFERENCES `qualities`(`id`);--> statement-breakpoint
ALTER TABLE `color_recipes` DROP COLUMN `denier`;--> statement-breakpoint
UPDATE `companies`
SET `phones` = JSON_ARRAY(TRIM(`mobile`))
WHERE (`phones` IS NULL OR TRIM(`phones`) = '' OR TRIM(`phones`) = '[]')
  AND `mobile` IS NOT NULL
  AND TRIM(`mobile`) <> '';--> statement-breakpoint
ALTER TABLE `companies` DROP COLUMN `mobile`;--> statement-breakpoint
ALTER TABLE `job_workers` DROP COLUMN `capacity_cones`;
