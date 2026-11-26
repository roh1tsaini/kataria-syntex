ALTER TABLE `parties` ADD `short_code` varchar(12);--> statement-breakpoint
ALTER TABLE `parties` ADD `city` varchar(60);--> statement-breakpoint
ALTER TABLE `parties` ADD `state` varchar(60);--> statement-breakpoint
ALTER TABLE `parties` ADD `print_name_on_document` int NOT NULL DEFAULT 1;--> statement-breakpoint
ALTER TABLE `parties` ADD `default_broker_id` varchar(36);--> statement-breakpoint
ALTER TABLE `parties` ADD `booking_station` varchar(120);--> statement-breakpoint
ALTER TABLE `parties` ADD `godown_address` text;--> statement-breakpoint
ALTER TABLE `parties` ADD `distance_km` int;--> statement-breakpoint
ALTER TABLE `qualities` ADD `family` varchar(16);--> statement-breakpoint
ALTER TABLE `qualities` ADD `denier_or_count` double;--> statement-breakpoint
ALTER TABLE `qualities` ADD `ply` int;--> statement-breakpoint
ALTER TABLE `qualities` ADD `quality_name` varchar(40);--> statement-breakpoint
ALTER TABLE `qualities` ADD `hsn_code` varchar(8);--> statement-breakpoint
ALTER TABLE `qualities` ADD `tube_color` varchar(30);--> statement-breakpoint
ALTER TABLE `qualities` ADD `aliases` text;--> statement-breakpoint
ALTER TABLE `colors` ADD `shade_system` varchar(16) NOT NULL DEFAULT 'customer_name';--> statement-breakpoint
ALTER TABLE `colors` ADD `depth` varchar(8);--> statement-breakpoint
ALTER TABLE `colors` ADD `default_quality_id` varchar(36);--> statement-breakpoint
ALTER TABLE `colors` ADD `aliases` text;--> statement-breakpoint
ALTER TABLE `tare_items` ADD `material` varchar(8);
