CREATE TABLE `management_events` (
  `id` varchar(36) NOT NULL,
  `actor_source` varchar(8) NOT NULL,
  `actor_id` varchar(36) NOT NULL,
  `owner_user_id` varchar(36) NOT NULL,
  `action` varchar(32) NOT NULL,
  `subject_id` varchar(36) NOT NULL,
  `at` varchar(24) NOT NULL,
  CONSTRAINT `management_events_id` PRIMARY KEY (`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_management_events_at` ON `management_events` (`at`, `id`);
