ALTER TABLE `tare_items` ADD `weight_kg` double;--> statement-breakpoint
ALTER TABLE `tare_items` ADD `applies_to` varchar(8) DEFAULT 'cone' NOT NULL;--> statement-breakpoint
UPDATE `tare_items` SET `weight_kg` = ROUND(`grams` / 1000, 3) WHERE `grams` IS NOT NULL;--> statement-breakpoint
ALTER TABLE `tare_items` DROP COLUMN `grams`;