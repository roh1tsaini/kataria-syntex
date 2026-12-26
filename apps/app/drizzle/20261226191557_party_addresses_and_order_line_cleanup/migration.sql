DELETE FROM `locations`;--> statement-breakpoint
ALTER TABLE `locations` ADD `title` varchar(120) NOT NULL;--> statement-breakpoint
ALTER TABLE `locations` ADD `position` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `order_lines` DROP COLUMN `notes`;--> statement-breakpoint
ALTER TABLE `parties` DROP COLUMN `address`;--> statement-breakpoint
ALTER TABLE `parties` DROP COLUMN `city`;--> statement-breakpoint
ALTER TABLE `parties` DROP COLUMN `state`;