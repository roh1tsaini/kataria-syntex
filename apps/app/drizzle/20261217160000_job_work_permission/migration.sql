UPDATE `work_roles`
SET `permissions` = JSON_ARRAY('stock.view', 'orders.view', 'orders.manage', 'masters.manage', 'packing.manage', 'challans.manage', 'history.restore', 'job_work.manage'),
    `version` = `version` + 1
WHERE `all_work_permissions` = 1;
