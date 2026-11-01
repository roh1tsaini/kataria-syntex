CREATE TABLE `history_version_counters` (
  `key` varchar(191) PRIMARY KEY,
  `last_version` int NOT NULL DEFAULT 0
);
--> statement-breakpoint
ALTER TABLE `history` ADD COLUMN `before_data` longtext;
--> statement-breakpoint
CREATE INDEX `idx_history_expiry` ON `history` (`at`, `id`);
