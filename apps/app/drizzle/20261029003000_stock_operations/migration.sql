CREATE TABLE `stock_operations` (
  `user_id` varchar(36) NOT NULL,
  `id` varchar(36) NOT NULL,
  `created_at` varchar(24) NOT NULL,
  `expires_at` varchar(24) NOT NULL,
  `scope` varchar(64) NOT NULL,
  `request_hash` varchar(64) NOT NULL,
  `state` varchar(16) NOT NULL,
  `result_version` int NOT NULL,
  `result` longtext,
  PRIMARY KEY (`user_id`, `id`),
  KEY `idx_stock_operations_expiry` (`expires_at`, `user_id`, `id`)
);
