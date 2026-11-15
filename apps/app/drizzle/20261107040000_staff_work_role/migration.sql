ALTER TABLE `users` ALTER COLUMN `role` SET DEFAULT 'staff';
--> statement-breakpoint
ALTER TABLE `users` ADD `work_role_id` varchar(36);
--> statement-breakpoint
ALTER TABLE `users` ADD CONSTRAINT `users_work_role_id_work_roles_id_fkey` FOREIGN KEY (`work_role_id`) REFERENCES `work_roles`(`id`);
