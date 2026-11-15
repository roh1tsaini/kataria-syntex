ALTER TABLE `users` ADD `username` varchar(32);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_users_username` ON `users` (`username`);
