ALTER TABLE `batches`
  ADD COLUMN `stock_revision` bigint NOT NULL DEFAULT 1,
  ADD COLUMN `quantity_review_required` int NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE `raw_stock_evidence` (
  `id` varchar(36) NOT NULL,
  `batch_id` varchar(36) NOT NULL,
  `kind` varchar(24) NOT NULL,
  `stock_revision` bigint NOT NULL,
  `user_id` varchar(36) NOT NULL,
  `at` varchar(24) NOT NULL,
  `evidence` longtext NOT NULL,
  CONSTRAINT `raw_stock_evidence_id` PRIMARY KEY (`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_raw_stock_evidence_batch_revision` ON `raw_stock_evidence` (`batch_id`, `stock_revision`);
--> statement-breakpoint
CREATE INDEX `idx_raw_stock_evidence_batch_kind_revision` ON `raw_stock_evidence` (`batch_id`, `kind`, `stock_revision`);
