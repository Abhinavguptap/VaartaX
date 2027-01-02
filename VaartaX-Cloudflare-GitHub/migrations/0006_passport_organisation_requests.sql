ALTER TABLE passport_organizations ADD COLUMN public_code TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS passport_org_public_code_idx ON passport_organizations(public_code);

CREATE TABLE IF NOT EXISTS passport_requests (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL,
  requester_email TEXT NOT NULL,
  requester_name TEXT NOT NULL,
  existing_passport_id TEXT,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_by_email TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS passport_requests_org_status_idx ON passport_requests(organization_id, status, created_at);
CREATE INDEX IF NOT EXISTS passport_requests_requester_idx ON passport_requests(requester_email, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS passport_requests_pending_unique_idx ON passport_requests(organization_id, requester_email, status);
