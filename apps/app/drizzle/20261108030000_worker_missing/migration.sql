CREATE TABLE `worker_missing_cases` (
  `id` varchar(36) NOT NULL,
  `company_id` varchar(36) NOT NULL,
  `worker_id` varchar(36) NOT NULL,
  `send_id` varchar(36) NOT NULL,
  `is_open` int NOT NULL,
  `revision` bigint NOT NULL,
  `data` longtext NOT NULL,
  CONSTRAINT `worker_missing_cases_id` PRIMARY KEY (`id`),
  INDEX `idx_worker_missing_company_send_open` (`company_id`,`send_id`,`is_open`,`id`),
  INDEX `idx_worker_missing_company_worker` (`company_id`,`worker_id`,`id`)
);
--> statement-breakpoint
CREATE TABLE `worker_responsibility_events` (
  `id` varchar(36) NOT NULL,
  `company_id` varchar(36) NOT NULL,
  `send_id` varchar(36) NOT NULL,
  `case_id` varchar(36),
  `user_id` varchar(36) NOT NULL,
  `operation_id` varchar(36) NOT NULL,
  `at` varchar(24) NOT NULL,
  `data` longtext NOT NULL,
  CONSTRAINT `worker_responsibility_events_id` PRIMARY KEY (`id`),
  UNIQUE INDEX `uq_worker_responsibility_operation` (`user_id`,`operation_id`),
  INDEX `idx_worker_responsibility_company_send_at` (`company_id`,`send_id`,`at`,`id`),
  INDEX `idx_worker_responsibility_case_at` (`case_id`,`at`,`id`)
);
