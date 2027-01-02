CREATE TABLE IF NOT EXISTS meeting_transcript_embeddings (
  segment_id TEXT PRIMARY KEY NOT NULL,
  meeting_id TEXT NOT NULL,
  owner_email TEXT NOT NULL,
  speaker_name TEXT NOT NULL,
  content TEXT NOT NULL,
  embedding_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS meeting_embeddings_meeting_idx ON meeting_transcript_embeddings(meeting_id, created_at);
CREATE INDEX IF NOT EXISTS meeting_embeddings_owner_idx ON meeting_transcript_embeddings(owner_email, meeting_id);
