ALTER TABLE `users` ALTER COLUMN `status` SET DEFAULT 'pending';
--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `password_hash`;
--> statement-breakpoint
ALTER TABLE `users` ADD `approved_by` varchar(36), ADD `approved_at` varchar(24);
--> statement-breakpoint
UPDATE `users` SET `status` = 'pending', `permission_version` = `permission_version` + 1;
--> statement-breakpoint
UPDATE `sessions` SET `revoked_at` = CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z') WHERE `revoked_at` IS NULL;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `totp_verified_at` varchar(24);
--> statement-breakpoint
ALTER TABLE `qr_logins`
  ADD `requested_name` varchar(60),
  ADD `device_platform` varchar(10) NOT NULL DEFAULT 'web',
  ADD `installation_id` varchar(64),
  ADD `device_user_agent` varchar(500),
  ADD `purpose` varchar(20) NOT NULL DEFAULT 'staff',
  ADD `claim_method` varchar(10) NOT NULL DEFAULT 'qr',
  ADD `target_user_id` varchar(36),
  ADD `target_permission_version` int,
  ADD `approved_device_id` varchar(36),
  ADD `approved_session_id` varchar(36),
  ADD `approver_permission_version` int,
  ADD `approval_method` varchar(24),
  ADD `totp_verified_at` varchar(24),
  ADD `otp_hash` varchar(64),
  ADD `otp_attempts` int NOT NULL DEFAULT 0,
  ADD `otp_expires_at` varchar(24),
  ADD `otp_sent_at` varchar(24);
--> statement-breakpoint
CREATE TABLE `owner_authenticators` (
  `user_id` varchar(36) PRIMARY KEY,
  `encrypted_secret` varchar(192),
  `last_counter` int NOT NULL DEFAULT -1,
  `pending_secret` varchar(192),
  `pending_request_id` varchar(36),
  `pending_expires_at` varchar(24),
  `updated_at` varchar(24) NOT NULL,
  CONSTRAINT `owner_authenticators_user_fk` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
);
--> statement-breakpoint
DROP TABLE `otp_codes`;
--> statement-breakpoint
CREATE INDEX `idx_qr_expiry` ON `qr_logins` (`expires_at`, `id`);
--> statement-breakpoint
CREATE INDEX `idx_rate_window` ON `rate_limits` (`window_start`, `key`);
