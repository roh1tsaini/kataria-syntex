CREATE TABLE `staff_logins` (
  `id` varchar(36) NOT NULL,
  `user_id` varchar(36),
  `permission_version` int,
  `identifier_hash` varchar(64) NOT NULL,
  `budget_key` varchar(64) NOT NULL,
  `claim_secret_hash` varchar(64) NOT NULL,
  `installation_id` varchar(64) NOT NULL,
  `device_label` varchar(100) NOT NULL,
  `otp_hash` varchar(64) NOT NULL,
  `encrypted_otp` text,
  `attempts` int NOT NULL DEFAULT 0,
  `created_at` varchar(24) NOT NULL,
  `expires_at` varchar(24) NOT NULL,
  `consumed_at` varchar(24),
  CONSTRAINT `staff_logins_id` PRIMARY KEY (`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_staff_logins_user` ON `staff_logins` (`user_id`);
--> statement-breakpoint
CREATE INDEX `idx_staff_logins_expiry` ON `staff_logins` (`expires_at`);
--> statement-breakpoint
CREATE INDEX `idx_staff_logins_budget` ON `staff_logins` (`budget_key`, `created_at`);
