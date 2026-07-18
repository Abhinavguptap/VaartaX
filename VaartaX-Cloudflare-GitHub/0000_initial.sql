CREATE TABLE `users` (
  `email` text PRIMARY KEY NOT NULL,
  `display_name` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE `auth_codes` (
  `id` text PRIMARY KEY NOT NULL,
  `email` text NOT NULL,
  `display_name` text,
  `mode` text NOT NULL,
  `code_hash` text NOT NULL,
  `expires_at` text NOT NULL,
  `attempts` integer DEFAULT 0 NOT NULL,
  `used_at` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX `auth_codes_email_created_idx` ON `auth_codes` (`email`, `created_at`);

CREATE TABLE `auth_sessions` (
  `id` text PRIMARY KEY NOT NULL,
  `email` text NOT NULL,
  `token_hash` text NOT NULL,
  `expires_at` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE UNIQUE INDEX `auth_sessions_token_hash_idx` ON `auth_sessions` (`token_hash`);
CREATE INDEX `auth_sessions_email_idx` ON `auth_sessions` (`email`);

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
  `ai_processed_segment_count` integer DEFAULT 0 NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX `meetings_owner_created_idx` ON `meetings` (`owner_email`, `created_at`);
CREATE UNIQUE INDEX `meetings_invite_token_idx` ON `meetings` (`invite_token`);

CREATE TABLE `meeting_invites` (
  `id` text PRIMARY KEY NOT NULL,
  `meeting_id` text NOT NULL,
  `email` text NOT NULL,
  `role` text DEFAULT 'participant' NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE UNIQUE INDEX `meeting_invites_meeting_email_idx` ON `meeting_invites` (`meeting_id`, `email`);
CREATE INDEX `meeting_invites_email_idx` ON `meeting_invites` (`email`);

CREATE TABLE `participants` (
  `id` text PRIMARY KEY NOT NULL,
  `meeting_id` text NOT NULL,
  `display_name` text NOT NULL,
  `email` text,
  `session_secret_hash` text DEFAULT '' NOT NULL,
  `translation_consent` integer DEFAULT 0 NOT NULL,
  `mic_on` integer DEFAULT 1 NOT NULL,
  `camera_on` integer DEFAULT 1 NOT NULL,
  `joined_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `last_seen_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX `participants_meeting_seen_idx` ON `participants` (`meeting_id`, `last_seen_at`);

CREATE TABLE `transcript_segments` (
  `id` text PRIMARY KEY NOT NULL,
  `meeting_id` text NOT NULL,
  `participant_id` text NOT NULL,
  `speaker_name` text NOT NULL,
  `content` text NOT NULL,
  `is_final` integer DEFAULT 1 NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX `transcript_meeting_created_idx` ON `transcript_segments` (`meeting_id`, `created_at`);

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
CREATE INDEX `tasks_owner_status_idx` ON `tasks` (`owner_email`, `status`);
CREATE INDEX `tasks_meeting_idx` ON `tasks` (`meeting_id`);

CREATE TABLE `decisions` (
  `id` text PRIMARY KEY NOT NULL,
  `meeting_id` text NOT NULL,
  `owner_email` text NOT NULL,
  `title` text NOT NULL,
  `decision_owner` text NOT NULL,
  `created_by_name` text DEFAULT 'Manual' NOT NULL,
  `source_timestamp` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX `decisions_owner_created_idx` ON `decisions` (`owner_email`, `created_at`);
CREATE INDEX `decisions_meeting_created_idx` ON `decisions` (`meeting_id`, `created_at`);

CREATE TABLE `meeting_signals` (
  `id` text PRIMARY KEY NOT NULL,
  `meeting_id` text NOT NULL,
  `from_participant_id` text NOT NULL,
  `to_participant_id` text NOT NULL,
  `signal_type` text NOT NULL,
  `payload` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX `signals_recipient_created_idx` ON `meeting_signals` (`meeting_id`, `to_participant_id`, `created_at`);

CREATE TABLE `meeting_chat` (
  `id` text PRIMARY KEY NOT NULL,
  `meeting_id` text NOT NULL,
  `owner_email` text NOT NULL,
  `role` text NOT NULL,
  `content` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX `meeting_chat_created_idx` ON `meeting_chat` (`meeting_id`, `created_at`);

CREATE TABLE `live_chat_messages` (
  `id` text PRIMARY KEY NOT NULL,
  `meeting_id` text NOT NULL,
  `participant_id` text NOT NULL,
  `sender_name` text NOT NULL,
  `content` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX `live_chat_meeting_created_idx` ON `live_chat_messages` (`meeting_id`, `created_at`);

CREATE TABLE `whiteboard_states` (
  `meeting_id` text PRIMARY KEY NOT NULL,
  `active` integer DEFAULT 0 NOT NULL,
  `strokes_json` text DEFAULT '[]' NOT NULL,
  `updated_by_name` text,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE `recordings` (
  `id` text PRIMARY KEY NOT NULL,
  `meeting_id` text,
  `owner_email` text NOT NULL,
  `object_key` text NOT NULL,
  `file_name` text NOT NULL,
  `content_type` text NOT NULL,
  `size_bytes` integer NOT NULL,
  `status` text DEFAULT 'queued' NOT NULL,
  `platform` text DEFAULT 'other' NOT NULL,
  `error_message` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX `recordings_owner_created_idx` ON `recordings` (`owner_email`, `created_at`);
