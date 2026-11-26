CREATE TABLE `pvc_tube_items` (
	`id` varchar(36) PRIMARY KEY,
	`supplier_id` varchar(36) NOT NULL,
	`size` varchar(40) NOT NULL,
	`pieces_per_bag` int NOT NULL DEFAULT 350,
	`loss_percent` double NOT NULL DEFAULT 2,
	`opening_kg` double NOT NULL DEFAULT 0,
	`opening_year` varchar(9) NOT NULL,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	CONSTRAINT `uq_pvc_tube_items_supplier_size` UNIQUE INDEX(`supplier_id`,`size`)
);
--> statement-breakpoint
CREATE TABLE `pvc_tube_ledger` (
	`id` varchar(36) PRIMARY KEY,
	`item_id` varchar(36) NOT NULL,
	`direction` varchar(8) NOT NULL,
	`date` varchar(10) NOT NULL,
	`challan_no` varchar(40),
	`bags` int,
	`pieces` int,
	`kg` double NOT NULL,
	`allowance_kg` double NOT NULL DEFAULT 0,
	`loss_percent` double NOT NULL DEFAULT 0,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_pvc_tube_ledger_item_date` ON `pvc_tube_ledger` (`item_id`,`date`,`id`);--> statement-breakpoint
ALTER TABLE `pvc_tube_items` ADD CONSTRAINT `pvc_tube_items_supplier_id_parties_id_fkey` FOREIGN KEY (`supplier_id`) REFERENCES `parties`(`id`);--> statement-breakpoint
ALTER TABLE `pvc_tube_ledger` ADD CONSTRAINT `pvc_tube_ledger_item_id_pvc_tube_items_id_fkey` FOREIGN KEY (`item_id`) REFERENCES `pvc_tube_items`(`id`);--> statement-breakpoint
UPDATE `work_roles`
SET `permissions` = JSON_ARRAY('stock.view', 'orders.view', 'orders.manage', 'receipts.manage', 'job_work.manage', 'job_work.settle', 'masters.manage', 'packing.manage', 'challans.manage', 'history.restore', 'pvc.manage'),
    `version` = `version` + 1
WHERE `all_work_permissions` = 1;
