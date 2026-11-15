ALTER TABLE `batches`
  MODIFY COLUMN `kg` double NULL,
  ADD COLUMN `all_material_moved` int NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `raw_entries`
  ADD COLUMN `bags` bigint NULL,
  ADD COLUMN `cones` bigint NULL;
