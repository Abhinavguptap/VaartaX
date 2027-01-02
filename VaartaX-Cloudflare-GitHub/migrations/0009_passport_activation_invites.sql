ALTER TABLE passport_requests ADD COLUMN invitation_token_hash TEXT;
ALTER TABLE passport_requests ADD COLUMN invitation_expires_at TEXT;
