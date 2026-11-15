ALTER TABLE `batches` MODIFY COLUMN `cones` bigint NULL;
--> statement-breakpoint
CREATE TABLE `worker_arrivals` (
  `id` varchar(36) NOT NULL,
  `company_id` varchar(36) NOT NULL,
  `worker_id` varchar(36) NOT NULL,
  `date` varchar(10) NOT NULL,
  `challan_no` varchar(60),
  `notes` varchar(1000),
  `gross_kg` double,
  `tare_kg` double,
  `net_kg` double,
  `revision` bigint NOT NULL DEFAULT 1,
  `created_by` varchar(36) NOT NULL,
  `updated_by` varchar(36) NOT NULL,
  `created_at` varchar(24) NOT NULL,
  `updated_at` varchar(24) NOT NULL,
  PRIMARY KEY (`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_worker_arrivals_company_date_id` ON `worker_arrivals` (`company_id`, `date`, `id`);
--> statement-breakpoint
CREATE INDEX `idx_worker_arrivals_worker_date_id` ON `worker_arrivals` (`worker_id`, `date`, `id`);
--> statement-breakpoint
CREATE TABLE `worker_return_outputs` (
  `id` varchar(36) NOT NULL,
  `arrival_id` varchar(36) NOT NULL,
  `position` int NOT NULL,
  `batch_id` varchar(36),
  `matching_status` varchar(20) NOT NULL,
  `qc_status` varchar(12) NOT NULL,
  `lot_no` varchar(40),
  `color_id` varchar(36),
  `denier` varchar(60),
  `cones` bigint,
  `bags` bigint,
  `gross_kg` double,
  `tare_kg` double,
  `net_kg` double,
  PRIMARY KEY (`id`),
  CONSTRAINT `worker_return_outputs_arrival_id_worker_arrivals_id_fkey` FOREIGN KEY (`arrival_id`) REFERENCES `worker_arrivals` (`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_worker_return_outputs_batch` ON `worker_return_outputs` (`batch_id`);
--> statement-breakpoint
CREATE INDEX `idx_worker_return_outputs_arrival_id` ON `worker_return_outputs` (`arrival_id`, `position`, `id`);
--> statement-breakpoint
CREATE INDEX `idx_worker_return_outputs_matching_status_id` ON `worker_return_outputs` (`matching_status`, `id`);
--> statement-breakpoint
CREATE TABLE `worker_return_sources` (
  `output_id` varchar(36) NOT NULL,
  `send_id` varchar(36) NOT NULL,
  `source_batch_id` varchar(36) NOT NULL,
  `net_kg` double,
  `cone_relation` varchar(12) NOT NULL,
  `cones` bigint,
  PRIMARY KEY (`output_id`, `send_id`),
  CONSTRAINT `worker_return_sources_output_id_worker_return_outputs_id_fkey` FOREIGN KEY (`output_id`) REFERENCES `worker_return_outputs` (`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_worker_return_sources_send_output` ON `worker_return_sources` (`send_id`, `output_id`);
--> statement-breakpoint
CREATE TABLE `worker_send_balances` (
  `send_id` varchar(36) NOT NULL,
  `company_id` varchar(36) NOT NULL,
  `worker_id` varchar(36) NOT NULL,
  `sent_net_kg` double NOT NULL,
  `received_known_net_kg` double NOT NULL DEFAULT 0,
  `unknown_return_count` bigint NOT NULL DEFAULT 0,
  `settled_missing_known_net_kg` double NOT NULL DEFAULT 0,
  `unknown_missing_settlement_count` bigint NOT NULL DEFAULT 0,
  `sent_cones` bigint,
  `returned_same_cones_known` bigint NOT NULL DEFAULT 0,
  `unknown_same_cone_return_count` bigint NOT NULL DEFAULT 0,
  `non_comparable_return_count` bigint NOT NULL DEFAULT 0,
  `settled_missing_same_cones_known` bigint NOT NULL DEFAULT 0,
  `unknown_missing_cone_settlement_count` bigint NOT NULL DEFAULT 0,
  `revision` bigint NOT NULL DEFAULT 1,
  `physical_complete_at` varchar(24),
  `closed_at` varchar(24),
  `closed_by` varchar(36),
  `updated_at` varchar(24) NOT NULL,
  PRIMARY KEY (`send_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_worker_send_balances_company_worker_send` ON `worker_send_balances` (`company_id`, `worker_id`, `send_id`);
--> statement-breakpoint
CREATE TABLE `worker_return_evidence` (
  `id` varchar(36) NOT NULL,
  `company_id` varchar(36) NOT NULL,
  `arrival_id` varchar(36) NOT NULL,
  `revision` bigint NOT NULL,
  `kind` varchar(24) NOT NULL,
  `user_id` varchar(36) NOT NULL,
  `at` varchar(24) NOT NULL,
  `data` longtext NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `worker_return_evidence_arrival_id_worker_arrivals_id_fkey` FOREIGN KEY (`arrival_id`) REFERENCES `worker_arrivals` (`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_worker_return_evidence_arrival_revision` ON `worker_return_evidence` (`arrival_id`, `revision`);
