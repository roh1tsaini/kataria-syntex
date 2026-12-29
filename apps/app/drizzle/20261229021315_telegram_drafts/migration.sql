CREATE TABLE `telegram_drafts` (
	`actor_id` varchar(16) NOT NULL,
	`chat_id` varchar(17) NOT NULL,
	`kind` varchar(24) NOT NULL,
	`step` varchar(24) NOT NULL,
	`payload_json` text NOT NULL,
	`question_message_id` int,
	`revision` int NOT NULL DEFAULT 1,
	`last_update_id` varchar(20),
	`updated_at` varchar(24) NOT NULL,
	`expires_at` varchar(24) NOT NULL,
	CONSTRAINT PRIMARY KEY(`actor_id`,`chat_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_telegram_drafts_expiry` ON `telegram_drafts` (`expires_at`,`actor_id`,`chat_id`);