DROP INDEX `idx_orders_company_due_date` ON `orders`;--> statement-breakpoint
ALTER TABLE `orders` DROP COLUMN `due_date`;