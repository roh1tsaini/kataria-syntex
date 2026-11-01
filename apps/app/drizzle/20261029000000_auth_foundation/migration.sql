ALTER TABLE `users` ADD `role` varchar(20) NOT NULL DEFAULT 'packer', ADD `status` varchar(20) NOT NULL DEFAULT 'active', ADD `permission_version` int NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE `devices` ADD `installation_id` varchar(64);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_devices_user_installation` ON `devices` (`user_id`, `installation_id`);
