CREATE TABLE IF NOT EXISTS company_brain_chunks (
  id TEXT PRIMARY KEY NOT NULL,
  document_id TEXT NOT NULL,
  owner_email TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS company_brain_chunks_owner_idx
  ON company_brain_chunks(owner_email, document_id);
CREATE UNIQUE INDEX IF NOT EXISTS company_brain_chunks_document_index_idx
  ON company_brain_chunks(document_id, chunk_index);
