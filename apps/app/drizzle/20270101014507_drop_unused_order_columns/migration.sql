DROP INDEX `idx_orders_company_order_no` ON `orders`;--> statement-breakpoint
DROP INDEX `idx_orders_denier_color` ON `orders`;--> statement-breakpoint
DROP INDEX `idx_orders_company_stage` ON `orders`;--> statement-breakpoint
ALTER TABLE `stock_operations` MODIFY COLUMN `result` longtext NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` DROP COLUMN `stage`;--> statement-breakpoint
ALTER TABLE `stock_operations` DROP COLUMN `state`;--> statement-breakpoint
ALTER TABLE `stock_operations` DROP COLUMN `result_version`;