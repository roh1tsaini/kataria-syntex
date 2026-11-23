CREATE TABLE `order_sequences` (
  `company_id` varchar(36) NOT NULL PRIMARY KEY,
  `next_number` int NOT NULL,
  CONSTRAINT `order_sequences_company_fk` FOREIGN KEY (`company_id`) REFERENCES `companies` (`id`)
);
--> statement-breakpoint
CREATE TABLE `orders` (
  `id` varchar(36) NOT NULL PRIMARY KEY,
  `company_id` varchar(36) NOT NULL,
  `number` int NOT NULL,
  `date` varchar(10) NOT NULL,
  `due_date` varchar(10),
  `party_id` varchar(36) NOT NULL,
  `order_type` varchar(16),
  `delivery_location_id` varchar(36),
  `delivery_location_name` varchar(120),
  `delivery_location_address` text,
  `party_reference` varchar(60),
  `notes` varchar(1000),
  `status` varchar(16) NOT NULL,
  `status_reason` varchar(1000),
  `status_changed_at` varchar(24),
  `revision` bigint NOT NULL DEFAULT 1,
  `created_by` varchar(36) NOT NULL,
  `created_at` varchar(24) NOT NULL,
  `updated_at` varchar(24) NOT NULL,
  `deleted_at` varchar(24),
  CONSTRAINT `orders_company_fk` FOREIGN KEY (`company_id`) REFERENCES `companies` (`id`),
  CONSTRAINT `orders_party_fk` FOREIGN KEY (`party_id`) REFERENCES `parties` (`id`),
  UNIQUE INDEX `uq_orders_company_number` (`company_id`,`number`),
  INDEX `idx_orders_company_date_id` (`company_id`,`deleted_at`,`date`,`id`),
  INDEX `idx_orders_company_status_date` (`company_id`,`deleted_at`,`status`,`date`,`id`),
  INDEX `idx_orders_company_party_date` (`company_id`,`deleted_at`,`party_id`,`date`,`id`)
);
--> statement-breakpoint
CREATE TABLE `order_lines` (
  `id` varchar(36) NOT NULL PRIMARY KEY,
  `order_id` varchar(36) NOT NULL,
  `position` int NOT NULL,
  `denier` varchar(60) NOT NULL,
  `color_id` varchar(36),
  `target_kg` double,
  `target_cones` bigint,
  `notes` varchar(500),
  `status` varchar(16) NOT NULL,
  `status_reason` varchar(1000),
  `status_changed_at` varchar(24),
  `created_at` varchar(24) NOT NULL,
  `updated_at` varchar(24) NOT NULL,
  CONSTRAINT `order_lines_order_fk` FOREIGN KEY (`order_id`) REFERENCES `orders` (`id`),
  CONSTRAINT `order_lines_color_fk` FOREIGN KEY (`color_id`) REFERENCES `colors` (`id`),
  INDEX `idx_order_lines_order_pos` (`order_id`,`position`),
  INDEX `idx_order_lines_denier_color` (`denier`,`color_id`)
);
--> statement-breakpoint
UPDATE `work_roles` SET `permissions` = '["stock.view","orders.view","orders.manage","receipts.manage","job_work.manage","job_work.settle","masters.manage","history.restore"]' WHERE `all_work_permissions` = 1;
