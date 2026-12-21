DELETE FROM `operation_records` WHERE `company_id` IS NULL;--> statement-breakpoint
CREATE TABLE `login_codes` (
	`id` varchar(36) PRIMARY KEY,
	`user_id` varchar(36),
	`auth_version` int,
	`identifier_hash` varchar(64) NOT NULL,
	`budget_key` varchar(64) NOT NULL,
	`claim_secret_hash` varchar(64) NOT NULL,
	`installation_id` varchar(64) NOT NULL,
	`device_label` varchar(100) NOT NULL,
	`otp_hash` varchar(64) NOT NULL,
	`attempts` int NOT NULL DEFAULT 0,
	`created_at` varchar(24) NOT NULL,
	`expires_at` varchar(24) NOT NULL,
	`consumed_at` varchar(24)
);
--> statement-breakpoint
ALTER TABLE `qr_logins` DROP FOREIGN KEY `qr_logins_granted_to_users_id_fkey`;--> statement-breakpoint
ALTER TABLE `users` DROP FOREIGN KEY `users_work_role_id_work_roles_id_fkey`;--> statement-breakpoint
DROP TABLE `staff_logins`;--> statement-breakpoint
DROP TABLE `telegram_admins`;--> statement-breakpoint
DROP TABLE `work_roles`;--> statement-breakpoint
DROP INDEX `idx_users_username` ON `users`;--> statement-breakpoint
ALTER TABLE `operation_records` MODIFY COLUMN `company_id` varchar(36) NOT NULL;--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `phone` varchar(20) NOT NULL;--> statement-breakpoint
ALTER TABLE `qr_logins` ADD `approver_auth_version` int;--> statement-breakpoint
ALTER TABLE `telegram_pending_actions` ADD `chat_id` varchar(17) NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `auth_version` int DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_login_codes_user` ON `login_codes` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_login_codes_expiry` ON `login_codes` (`expires_at`);--> statement-breakpoint
CREATE INDEX `idx_login_codes_budget` ON `login_codes` (`budget_key`,`created_at`);--> statement-breakpoint
ALTER TABLE `qr_logins` DROP COLUMN `requested_name`;--> statement-breakpoint
ALTER TABLE `qr_logins` DROP COLUMN `purpose`;--> statement-breakpoint
ALTER TABLE `qr_logins` DROP COLUMN `claim_method`;--> statement-breakpoint
ALTER TABLE `qr_logins` DROP COLUMN `target_user_id`;--> statement-breakpoint
ALTER TABLE `qr_logins` DROP COLUMN `target_permission_version`;--> statement-breakpoint
ALTER TABLE `qr_logins` DROP COLUMN `identifier`;--> statement-breakpoint
ALTER TABLE `qr_logins` DROP COLUMN `granted_to`;--> statement-breakpoint
ALTER TABLE `qr_logins` DROP COLUMN `approver_permission_version`;--> statement-breakpoint
ALTER TABLE `qr_logins` DROP COLUMN `approval_method`;--> statement-breakpoint
ALTER TABLE `qr_logins` DROP COLUMN `totp_verified_at`;--> statement-breakpoint
ALTER TABLE `qr_logins` DROP COLUMN `otp_hash`;--> statement-breakpoint
ALTER TABLE `qr_logins` DROP COLUMN `otp_attempts`;--> statement-breakpoint
ALTER TABLE `qr_logins` DROP COLUMN `otp_expires_at`;--> statement-breakpoint
ALTER TABLE `qr_logins` DROP COLUMN `otp_sent_at`;--> statement-breakpoint
ALTER TABLE `telegram_pending_actions` DROP COLUMN `group_id`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `username`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `role`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `work_role_id`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `permission_version`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `approved_by`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `approved_at`;--> statement-breakpoint
ALTER TABLE `management_events` DROP COLUMN `actor_source`;--> statement-breakpoint
ALTER TABLE `management_events` DROP COLUMN `owner_user_id`;--> statement-breakpoint
ALTER TABLE `sessions` DROP COLUMN `totp_verified_at`;
