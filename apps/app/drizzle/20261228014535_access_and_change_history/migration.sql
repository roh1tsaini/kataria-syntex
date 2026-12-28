CREATE TABLE `change_history` (
	`id` varchar(36) PRIMARY KEY,
	`at` varchar(24) NOT NULL,
	`actor_id` varchar(36) NOT NULL,
	`actor_name` varchar(120) NOT NULL,
	`area` varchar(16) NOT NULL,
	`action` varchar(10) NOT NULL,
	`entity_id` varchar(36) NOT NULL,
	`title` varchar(200) NOT NULL,
	`company_id` varchar(36),
	`changes` text NOT NULL
);
--> statement-breakpoint
DROP TABLE `management_events`;--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `phone` varchar(20);--> statement-breakpoint
ALTER TABLE `users` ADD `role` varchar(10) DEFAULT 'staff' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `access` varchar(300) DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_change_history_at` ON `change_history` (`at`,`id`);--> statement-breakpoint
CREATE INDEX `idx_change_history_area` ON `change_history` (`area`,`at`,`id`);