ALTER TABLE company_brain_document_users ADD COLUMN can_view INTEGER NOT NULL DEFAULT 1;
ALTER TABLE company_brain_document_users ADD COLUMN can_download INTEGER NOT NULL DEFAULT 0;
ALTER TABLE company_brain_document_users ADD COLUMN device_id TEXT;

ALTER TABLE company_brain_devices ADD COLUMN user_email TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS brain_device_org_user_status_idx ON company_brain_devices(organization_id, user_email, status);
CREATE INDEX IF NOT EXISTS brain_document_user_download_idx ON company_brain_document_users(user_email, can_download, device_id);
