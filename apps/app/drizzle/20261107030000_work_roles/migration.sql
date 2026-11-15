CREATE TABLE `work_roles` (
  `id` varchar(36) NOT NULL,
  `name` varchar(60) NOT NULL,
  `name_key` varchar(240) NOT NULL,
  `permissions` text NOT NULL,
  `all_work_permissions` int NOT NULL DEFAULT 0,
  `version` int NOT NULL DEFAULT 1,
  `created_at` varchar(24) NOT NULL,
  `updated_at` varchar(24) NOT NULL,
  `created_by` varchar(36) NOT NULL,
  `updated_by` varchar(36) NOT NULL,
  PRIMARY KEY (`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_work_roles_name_key` ON `work_roles` (`name_key`);
--> statement-breakpoint
CREATE INDEX `idx_work_roles_name` ON `work_roles` (`name`);
