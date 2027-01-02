let schemaReady: Promise<void> | null = null;

export function ensureDatabaseSchema(db: D1Database): Promise<void> {
  if (!schemaReady) {
    schemaReady = db.exec(SCHEMA_SQL).then(() => undefined).catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (email TEXT PRIMARY KEY NOT NULL, display_name TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE TABLE IF NOT EXISTS auth_codes (id TEXT PRIMARY KEY NOT NULL, email TEXT NOT NULL, display_name TEXT, mode TEXT NOT NULL, code_hash TEXT NOT NULL, expires_at TEXT NOT NULL, attempts INTEGER DEFAULT 0 NOT NULL, used_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE INDEX IF NOT EXISTS auth_codes_email_created_idx ON auth_codes (email, created_at);
CREATE TABLE IF NOT EXISTS auth_sessions (id TEXT PRIMARY KEY NOT NULL, email TEXT NOT NULL, token_hash TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS auth_sessions_token_hash_idx ON auth_sessions (token_hash);
CREATE INDEX IF NOT EXISTS auth_sessions_email_idx ON auth_sessions (email);
CREATE TABLE IF NOT EXISTS meetings (id TEXT PRIMARY KEY NOT NULL, owner_email TEXT NOT NULL, title TEXT NOT NULL, scheduled_at TEXT, started_at TEXT, ended_at TEXT, status TEXT DEFAULT 'scheduled' NOT NULL, invite_token TEXT NOT NULL, room_code TEXT NOT NULL, transcript_status TEXT DEFAULT 'ready' NOT NULL, ai_processed_segment_count INTEGER DEFAULT 0 NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE INDEX IF NOT EXISTS meetings_owner_created_idx ON meetings (owner_email, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS meetings_invite_token_idx ON meetings (invite_token);
CREATE TABLE IF NOT EXISTS meeting_invites (id TEXT PRIMARY KEY NOT NULL, meeting_id TEXT NOT NULL, email TEXT NOT NULL, role TEXT DEFAULT 'participant' NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS meeting_invites_meeting_email_idx ON meeting_invites (meeting_id, email);
CREATE INDEX IF NOT EXISTS meeting_invites_email_idx ON meeting_invites (email);
CREATE TABLE IF NOT EXISTS participants (id TEXT PRIMARY KEY NOT NULL, meeting_id TEXT NOT NULL, display_name TEXT NOT NULL, email TEXT, session_secret_hash TEXT DEFAULT '' NOT NULL, translation_consent INTEGER DEFAULT 0 NOT NULL, mic_on INTEGER DEFAULT 1 NOT NULL, camera_on INTEGER DEFAULT 1 NOT NULL, joined_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, last_seen_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE INDEX IF NOT EXISTS participants_meeting_seen_idx ON participants (meeting_id, last_seen_at);
CREATE TABLE IF NOT EXISTS transcript_segments (id TEXT PRIMARY KEY NOT NULL, meeting_id TEXT NOT NULL, participant_id TEXT NOT NULL, speaker_name TEXT NOT NULL, content TEXT NOT NULL, is_final INTEGER DEFAULT 1 NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE INDEX IF NOT EXISTS transcript_meeting_created_idx ON transcript_segments (meeting_id, created_at);
CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY NOT NULL, meeting_id TEXT NOT NULL, owner_email TEXT NOT NULL, title TEXT NOT NULL, assignee TEXT NOT NULL, assignee_email TEXT, deadline TEXT, priority TEXT DEFAULT 'normal' NOT NULL, status TEXT DEFAULT 'open' NOT NULL, created_by_name TEXT NOT NULL, source_timestamp TEXT, email_status TEXT DEFAULT 'not_requested' NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE INDEX IF NOT EXISTS tasks_owner_status_idx ON tasks (owner_email, status);
CREATE INDEX IF NOT EXISTS tasks_meeting_idx ON tasks (meeting_id);
CREATE TABLE IF NOT EXISTS decisions (id TEXT PRIMARY KEY NOT NULL, meeting_id TEXT NOT NULL, owner_email TEXT NOT NULL, title TEXT NOT NULL, decision_owner TEXT NOT NULL, created_by_name TEXT DEFAULT 'Manual' NOT NULL, source_timestamp TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE INDEX IF NOT EXISTS decisions_owner_created_idx ON decisions (owner_email, created_at);
CREATE INDEX IF NOT EXISTS decisions_meeting_created_idx ON decisions (meeting_id, created_at);
CREATE TABLE IF NOT EXISTS meeting_signals (id TEXT PRIMARY KEY NOT NULL, meeting_id TEXT NOT NULL, from_participant_id TEXT NOT NULL, to_participant_id TEXT NOT NULL, signal_type TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE INDEX IF NOT EXISTS signals_recipient_created_idx ON meeting_signals (meeting_id, to_participant_id, created_at);
CREATE TABLE IF NOT EXISTS meeting_chat (id TEXT PRIMARY KEY NOT NULL, meeting_id TEXT NOT NULL, owner_email TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE INDEX IF NOT EXISTS meeting_chat_created_idx ON meeting_chat (meeting_id, created_at);
CREATE TABLE IF NOT EXISTS live_chat_messages (id TEXT PRIMARY KEY NOT NULL, meeting_id TEXT NOT NULL, participant_id TEXT NOT NULL, sender_name TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE INDEX IF NOT EXISTS live_chat_meeting_created_idx ON live_chat_messages (meeting_id, created_at);
CREATE TABLE IF NOT EXISTS whiteboard_states (meeting_id TEXT PRIMARY KEY NOT NULL, active INTEGER DEFAULT 0 NOT NULL, strokes_json TEXT DEFAULT '[]' NOT NULL, updated_by_name TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE TABLE IF NOT EXISTS recordings (id TEXT PRIMARY KEY NOT NULL, meeting_id TEXT, owner_email TEXT NOT NULL, object_key TEXT NOT NULL, file_name TEXT NOT NULL, content_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, status TEXT DEFAULT 'queued' NOT NULL, platform TEXT DEFAULT 'other' NOT NULL, error_message TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE INDEX IF NOT EXISTS recordings_owner_created_idx ON recordings (owner_email, created_at);
CREATE TABLE IF NOT EXISTS auth_credentials (email TEXT PRIMARY KEY NOT NULL, password_hash TEXT NOT NULL, recovery_code_hash TEXT NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE TABLE IF NOT EXISTS company_brain_documents (id TEXT PRIMARY KEY NOT NULL, owner_email TEXT NOT NULL, file_name TEXT NOT NULL, content_type TEXT NOT NULL, object_key TEXT NOT NULL, extracted_text TEXT DEFAULT '' NOT NULL, status TEXT DEFAULT 'indexed' NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE INDEX IF NOT EXISTS company_brain_owner_created_idx ON company_brain_documents (owner_email, created_at);
CREATE TABLE IF NOT EXISTS company_brain_chunks (id TEXT PRIMARY KEY NOT NULL, document_id TEXT NOT NULL, owner_email TEXT NOT NULL, chunk_index INTEGER NOT NULL, content TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE INDEX IF NOT EXISTS company_brain_chunks_owner_idx ON company_brain_chunks (owner_email, document_id);
CREATE UNIQUE INDEX IF NOT EXISTS company_brain_chunks_document_index_idx ON company_brain_chunks (document_id, chunk_index);
CREATE TABLE IF NOT EXISTS password_resets (id TEXT PRIMARY KEY NOT NULL, email TEXT NOT NULL, token_hash TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS password_resets_token_hash_idx ON password_resets (token_hash);
CREATE INDEX IF NOT EXISTS password_resets_email_created_idx ON password_resets (email, created_at);
`;
