CREATE TABLE `live_chat_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`meeting_id` text NOT NULL,
	`participant_id` text NOT NULL,
	`sender_name` text NOT NULL,
	`content` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `live_chat_meeting_created_idx` ON `live_chat_messages` (`meeting_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `meeting_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`meeting_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text DEFAULT 'participant' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `meeting_invites_meeting_email_idx` ON `meeting_invites` (`meeting_id`,`email`);--> statement-breakpoint
CREATE INDEX `meeting_invites_email_idx` ON `meeting_invites` (`email`);--> statement-breakpoint
CREATE TABLE `whiteboard_states` (
	`meeting_id` text PRIMARY KEY NOT NULL,
	`active` integer DEFAULT false NOT NULL,
	`strokes_json` text DEFAULT '[]' NOT NULL,
	`updated_by_name` text,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE `recordings` ADD `platform` text DEFAULT 'other' NOT NULL;--> statement-breakpoint
ALTER TABLE `recordings` ADD `error_message` text;