CREATE TABLE `challan_type_moves` (
	`old_id` varchar(16) PRIMARY KEY,
	`company_id` varchar(36) NOT NULL,
	`new_id` varchar(16) NOT NULL,
	`place` int NOT NULL
);
--> statement-breakpoint
INSERT INTO `challan_type_moves` (`old_id`, `company_id`, `new_id`, `place`)
SELECT `id`, `company_id`, `challan_type`, ROW_NUMBER() OVER (PARTITION BY `company_id`, `challan_type` ORDER BY `created_at`, `id`)
FROM `challan_types`
WHERE `challan_type` IN ('delivery', 'job_work');
--> statement-breakpoint
UPDATE `operation_records` `r`
INNER JOIN `challan_type_moves` `m`
	ON `m`.`company_id` = `r`.`company_id`
	AND `m`.`old_id` = JSON_UNQUOTE(JSON_EXTRACT(`r`.`data`, '$.typeId'))
SET `r`.`data` = JSON_SET(`r`.`data`, '$.typeId', `m`.`new_id`)
WHERE `m`.`place` = 1;
--> statement-breakpoint
UPDATE `challan_drafts` `d`
INNER JOIN `challan_type_moves` `m`
	ON `m`.`company_id` = `d`.`company_id`
	AND `m`.`old_id` = JSON_UNQUOTE(JSON_EXTRACT(`d`.`data`, '$.typeId'))
SET `d`.`data` = JSON_SET(`d`.`data`, '$.typeId', `m`.`new_id`, '$.typeName', IF(`m`.`new_id` = 'delivery', 'Delivery Challan', 'Job Work Delivery Challan'));
--> statement-breakpoint
UPDATE `challan_numbers` `n`
INNER JOIN `challan_type_moves` `m`
	ON `m`.`company_id` = `n`.`company_id`
	AND `m`.`old_id` = `n`.`type_id`
SET `n`.`type_id` = `m`.`new_id`
WHERE `m`.`place` = 1;
--> statement-breakpoint
INSERT INTO `operation_sequences` (`scope`, `series`, `financial_year`, `next_number`)
SELECT `s`.`scope`, `m`.`new_id`, `s`.`financial_year`, `s`.`next_number`
FROM `operation_sequences` `s`
INNER JOIN `challan_type_moves` `m`
	ON `m`.`company_id` = `s`.`scope`
	AND `m`.`old_id` = `s`.`series`
WHERE `m`.`place` = 1;
--> statement-breakpoint
DELETE FROM `operation_sequences` WHERE `series` IN (SELECT `old_id` FROM `challan_type_moves`);
--> statement-breakpoint
CREATE TABLE `fixed_challan_types` (
	`company_id` varchar(36) NOT NULL,
	`id` varchar(16) NOT NULL,
	`name` varchar(80) NOT NULL,
	`prefix` varchar(24) NOT NULL DEFAULT '',
	`suffix` varchar(24) NOT NULL DEFAULT '',
	`terms` text,
	`reset_on_financial_year` int NOT NULL DEFAULT 0,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL,
	PRIMARY KEY(`company_id`,`id`)
);
--> statement-breakpoint
INSERT INTO `fixed_challan_types` (`company_id`, `id`, `name`, `prefix`, `suffix`, `terms`, `reset_on_financial_year`, `created_at`, `updated_at`)
SELECT
	`t`.`company_id`,
	COALESCE(`m`.`new_id`, `t`.`id`),
	CASE
		WHEN `m`.`new_id` = 'delivery' THEN 'Delivery Challan'
		WHEN `m`.`new_id` = 'job_work' THEN 'Job Work Delivery Challan'
		WHEN LOWER(REPLACE(`t`.`name`, ' ', '')) IN ('deliverychallan', 'jobworkdeliverychallan') THEN CONCAT(LEFT(`t`.`name`, 71), ' (custom)')
		ELSE `t`.`name`
	END,
	`t`.`prefix`, `t`.`suffix`, `t`.`terms`, `t`.`reset_on_financial_year`, `t`.`created_at`, `t`.`updated_at`
FROM `challan_types` `t`
LEFT JOIN `challan_type_moves` `m` ON `m`.`old_id` = `t`.`id`
WHERE `m`.`place` = 1 OR `m`.`old_id` IS NULL;
--> statement-breakpoint
DROP TABLE `challan_types`;
--> statement-breakpoint
RENAME TABLE `fixed_challan_types` TO `challan_types`;
--> statement-breakpoint
DROP TABLE `challan_type_moves`;
