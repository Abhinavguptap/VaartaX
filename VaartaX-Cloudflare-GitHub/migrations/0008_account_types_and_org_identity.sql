ALTER TABLE users ADD COLUMN account_type TEXT NOT NULL DEFAULT 'individual';
ALTER TABLE passport_organizations ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE passport_organizations ADD COLUMN official_email TEXT NOT NULL DEFAULT '';
ALTER TABLE passport_organizations ADD COLUMN website TEXT NOT NULL DEFAULT '';
ALTER TABLE passport_organizations ADD COLUMN contact_name TEXT NOT NULL DEFAULT '';
ALTER TABLE passport_organization_members ADD COLUMN organization_username TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS passport_org_username_unique_idx ON passport_organization_members(organization_id, organization_username) WHERE organization_username <> '';
