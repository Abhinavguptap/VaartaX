ALTER TABLE `participants` ADD `admission_status` text DEFAULT 'pending' NOT NULL;
UPDATE `participants` SET `admission_status` = 'admitted';
