ALTER TABLE `raw_entries` ADD `entry_kind` varchar(20) NOT NULL DEFAULT 'receipt';--> statement-breakpoint
ALTER TABLE `raw_entries` ADD `each_bag_kg` double;--> statement-breakpoint
ALTER TABLE `raw_entries` ADD `boxes` bigint;--> statement-breakpoint
ALTER TABLE `raw_entries` ADD `do_no` varchar(60);--> statement-breakpoint
ALTER TABLE `raw_entries` ADD `invoice_no` varchar(60);--> statement-breakpoint
ALTER TABLE `raw_entries` ADD `credit_note_with_stock` int NOT NULL DEFAULT 0;
