CREATE TABLE `telegram_admins` (
  `telegram_id` varchar(16) NOT NULL,
  `enabled` int NOT NULL DEFAULT 1,
  `created_at` varchar(24) NOT NULL,
  `updated_at` varchar(24) NOT NULL,
  PRIMARY KEY (`telegram_id`),
  KEY `idx_telegram_admins_enabled` (`enabled`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
--> statement-breakpoint
CREATE TABLE `telegram_pending_actions` (
  `nonce` varchar(36) NOT NULL,
  `source_update_id` varchar(20) NOT NULL,
  `actor_id` varchar(16) NOT NULL,
  `group_id` varchar(17) NOT NULL,
  `action_kind` varchar(32) NOT NULL,
  `payload_json` text NOT NULL,
  `status` varchar(10) NOT NULL,
  `created_at` varchar(24) NOT NULL,
  `expires_at` varchar(24) NOT NULL,
  `consumed_at` varchar(24) DEFAULT NULL,
  `cancelled_at` varchar(24) DEFAULT NULL,
  PRIMARY KEY (`nonce`),
  UNIQUE KEY `idx_telegram_pending_source_update` (`source_update_id`),
  KEY `idx_telegram_pending_expiry` (`expires_at`, `nonce`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
