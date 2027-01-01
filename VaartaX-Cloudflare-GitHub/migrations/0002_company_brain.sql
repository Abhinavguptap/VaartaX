CREATE TABLE IF NOT EXISTS company_brain_documents (
  id TEXT PRIMARY KEY NOT NULL,
  owner_email TEXT NOT NULL,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  object_key TEXT NOT NULL,
  extracted_text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'indexed',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS company_brain_owner_created_idx
  ON company_brain_documents(owner_email, created_at);
