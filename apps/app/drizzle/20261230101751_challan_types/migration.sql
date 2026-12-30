DROP TABLE `operation_series_settings`;
--> statement-breakpoint
CREATE TABLE `challan_types` (
	`id` varchar(16) PRIMARY KEY,
	`company_id` varchar(36) NOT NULL,
	`name` varchar(80) NOT NULL,
	`challan_type` varchar(24) NOT NULL,
	`prefix` varchar(24) NOT NULL DEFAULT '',
	`suffix` varchar(24) NOT NULL DEFAULT '',
	`terms` text,
	`reset_on_financial_year` int NOT NULL DEFAULT 0,
	`created_at` varchar(24) NOT NULL,
	`updated_at` varchar(24) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_challan_types_company` ON `challan_types` (`company_id`);
--> statement-breakpoint
UPDATE `operation_records` SET `data` = JSON_SET(`data`, '$.typeId', LOWER(JSON_UNQUOTE(JSON_EXTRACT(`data`, '$.seriesCode'))), '$.typeName', COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(`data`, '$.customHeading')), ''), 'Delivery Challan')) WHERE `kind` = 'challan';
--> statement-breakpoint
UPDATE `operation_records` SET `data` = JSON_SET(`data`, '$.typeId', IF(JSON_TYPE(JSON_EXTRACT(`data`, '$.challanNo')) = 'STRING', 'jw1', NULL), '$.typeName', IF(JSON_TYPE(JSON_EXTRACT(`data`, '$.challanNo')) = 'STRING', 'Job Work Challan', '')) WHERE `kind` = 'job_work';