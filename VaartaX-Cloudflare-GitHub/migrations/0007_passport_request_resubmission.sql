DROP INDEX IF EXISTS passport_requests_pending_unique_idx;
CREATE INDEX IF NOT EXISTS passport_requests_pending_idx ON passport_requests(organization_id, requester_email, status);
