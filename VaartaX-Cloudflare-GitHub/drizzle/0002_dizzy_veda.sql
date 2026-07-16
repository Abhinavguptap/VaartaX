ALTER TABLE `decisions` ADD `created_by_name` text DEFAULT 'Manual' NOT NULL;--> statement-breakpoint
ALTER TABLE `meetings` ADD `ai_processed_segment_count` integer DEFAULT 0 NOT NULL;