CREATE TABLE IF NOT EXISTS `challan_numbers` (
	`record_id` varchar(36) PRIMARY KEY,
	`company_id` varchar(36) NOT NULL,
	`type_id` varchar(36) NOT NULL,
	`financial_year` varchar(10) NOT NULL,
	`challan_no` varchar(80) NOT NULL,
	`number` int NOT NULL,
	INDEX `idx_challan_numbers_number` (`company_id`,`type_id`,`number`,`financial_year`)
);
--> statement-breakpoint
DELETE FROM `challan_numbers`;
--> statement-breakpoint
INSERT INTO `challan_numbers` (`record_id`, `company_id`, `type_id`, `financial_year`, `challan_no`, `number`)
SELECT
	`held`.`id`,
	`held`.`company_id`,
	`held`.`type_id`,
	`held`.`financial_year`,
	`held`.`challan_no`,
	CASE
		WHEN LEFT(`held`.`challan_no`, CHAR_LENGTH(`held`.`head`)) = `held`.`head`
			AND RIGHT(`held`.`challan_no`, CHAR_LENGTH(`held`.`tail`)) = `held`.`tail`
			AND SUBSTRING(`held`.`challan_no`, CHAR_LENGTH(`held`.`head`) + 1, CHAR_LENGTH(`held`.`challan_no`) - CHAR_LENGTH(`held`.`head`) - CHAR_LENGTH(`held`.`tail`)) REGEXP '^[1-9][0-9]{0,8}$'
		THEN CAST(SUBSTRING(`held`.`challan_no`, CHAR_LENGTH(`held`.`head`) + 1, CHAR_LENGTH(`held`.`challan_no`) - CHAR_LENGTH(`held`.`head`) - CHAR_LENGTH(`held`.`tail`)) AS SIGNED)
		ELSE 0
	END
FROM (
	SELECT
		`r`.`id`,
		`r`.`company_id`,
		COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`r`.`data`, '$.typeId')), '') AS `type_id`,
		CASE
			WHEN SUBSTRING(`r`.`date`, 6, 2) >= '04'
			THEN CONCAT(LEFT(`r`.`date`, 4), '-', LPAD(MOD(CAST(LEFT(`r`.`date`, 4) AS SIGNED) + 1, 100), 2, '0'))
			ELSE CONCAT(CAST(LEFT(`r`.`date`, 4) AS SIGNED) - 1, '-', LPAD(MOD(CAST(LEFT(`r`.`date`, 4) AS SIGNED), 100), 2, '0'))
		END AS `financial_year`,
		JSON_UNQUOTE(JSON_EXTRACT(`r`.`data`, '$.challanNo')) AS `challan_no`,
		CONCAT(TRIM(COALESCE(`t`.`prefix`, '')), CASE WHEN TRIM(COALESCE(`t`.`prefix`, '')) = '' OR RIGHT(TRIM(`t`.`prefix`), 1) IN ('-', '/') THEN '' ELSE '-' END) AS `head`,
		TRIM(COALESCE(`t`.`suffix`, '')) AS `tail`
	FROM `operation_records` `r`
	LEFT JOIN `challan_types` `t`
		ON `t`.`id` = JSON_UNQUOTE(JSON_EXTRACT(`r`.`data`, '$.typeId'))
		AND `t`.`company_id` = `r`.`company_id`
	WHERE JSON_TYPE(JSON_EXTRACT(`r`.`data`, '$.challanNo')) = 'STRING'
) `held`;
