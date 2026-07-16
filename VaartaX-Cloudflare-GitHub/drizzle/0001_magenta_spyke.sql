CREATE TABLE `meeting_chat` (
	`id` text PRIMARY KEY NOT NULL,
	`meeting_id` text NOT NULL,
	`owner_email` text NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `meeting_chat_created_idx` ON `meeting_chat` (`meeting_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `meeting_signals` (
	`id` text PRIMARY KEY NOT NULL,
	`meeting_id` text NOT NULL,
	`from_participant_id` text NOT NULL,
	`to_participant_id` text NOT NULL,
	`signal_type` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `signals_recipient_created_idx` ON `meeting_signals` (`meeting_id`,`to_participant_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `participants` (
	`id` text PRIMARY KEY NOT NULL,
	`meeting_id` text NOT NULL,
	`display_name` text NOT NULL,
	`email` text,
	`joined_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`last_seen_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `participants_meeting_seen_idx` ON `participants` (`meeting_id`,`last_seen_at`);--> statement-breakpoint
CREATE TABLE `transcript_segments` (
	`id` text PRIMARY KEY NOT NULL,
	`meeting_id` text NOT NULL,
	`participant_id` text NOT NULL,
	`speaker_name` text NOT NULL,
	`content` text NOT NULL,
	`is_final` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `transcript_meeting_created_idx` ON `transcript_segments` (`meeting_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `users` (
	`email` text PRIMARY KEY NOT NULL,
	`display_name` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
DROP TABLE `decisions`;--> statement-breakpoint
CREATE TABLE `decisions` (
	`id` text PRIMARY KEY NOT NULL,
	`meeting_id` text NOT NULL,
	`owner_email` text NOT NULL,
	`title` text NOT NULL,
	`decision_owner` text NOT NULL,
	`source_timestamp` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `decisions_owner_created_idx` ON `decisions` (`owner_email`,`created_at`);--> statement-breakpoint
CREATE INDEX `decisions_meeting_created_idx` ON `decisions` (`meeting_id`,`created_at`);--> statement-breakpoint
DROP TABLE `meetings`;--> statement-breakpoint
CREATE TABLE `meetings` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_email` text NOT NULL,
	`title` text NOT NULL,
	`scheduled_at` text,
	`started_at` text,
	`ended_at` text,
	`status` text DEFAULT 'scheduled' NOT NULL,
	`invite_token` text NOT NULL,
	`room_code` text NOT NULL,
	`transcript_status` text DEFAULT 'ready' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `meetings_owner_created_idx` ON `meetings` (`owner_email`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `meetings_invite_token_idx` ON `meetings` (`invite_token`);--> statement-breakpoint
DROP TABLE `tasks`;--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`meeting_id` text NOT NULL,
	`owner_email` text NOT NULL,
	`title` text NOT NULL,
	`assignee` text NOT NULL,
	`assignee_email` text,
	`deadline` text,
	`priority` text DEFAULT 'normal' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`created_by_name` text NOT NULL,
	`source_timestamp` text,
	`email_status` text DEFAULT 'not_requested' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `tasks_owner_status_idx` ON `tasks` (`owner_email`,`status`);--> statement-breakpoint
CREATE INDEX `tasks_meeting_idx` ON `tasks` (`meeting_id`);
