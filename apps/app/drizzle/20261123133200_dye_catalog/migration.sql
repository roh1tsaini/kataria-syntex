CREATE TABLE `dye_catalog` (
	`id` int AUTO_INCREMENT PRIMARY KEY,
	`catalog_key` varbinary(544) NOT NULL,
	`name` varchar(120) NOT NULL,
	`shade` varchar(32) NOT NULL,
	`source_url` varchar(512) NOT NULL,
	`first_seen_at` varchar(24) NOT NULL,
	`last_seen_at` varchar(24) NOT NULL,
	CONSTRAINT `idx_dye_catalog_key` UNIQUE INDEX(`catalog_key`)
);
