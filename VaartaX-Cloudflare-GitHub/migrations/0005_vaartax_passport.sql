CREATE TABLE IF NOT EXISTS passport_organizations (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  created_by_email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS passport_org_creator_idx ON passport_organizations(created_by_email, created_at);

CREATE TABLE IF NOT EXISTS passport_organization_members (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS passport_org_member_unique_idx ON passport_organization_members(organization_id, email);
CREATE INDEX IF NOT EXISTS passport_org_member_email_idx ON passport_organization_members(email, status);

CREATE TABLE IF NOT EXISTS passports (
  id TEXT PRIMARY KEY NOT NULL,
  passport_code TEXT NOT NULL,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  created_by_organization_id TEXT NOT NULL,
  created_by_email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS passports_code_unique_idx ON passports(passport_code);
CREATE UNIQUE INDEX IF NOT EXISTS passports_email_unique_idx ON passports(email);
CREATE INDEX IF NOT EXISTS passports_creator_org_idx ON passports(created_by_organization_id, created_at);

CREATE TABLE IF NOT EXISTS passport_organization_links (
  id TEXT PRIMARY KEY NOT NULL,
  passport_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  relationship_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  linked_by_email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS passport_org_link_unique_idx ON passport_organization_links(passport_id, organization_id);
CREATE INDEX IF NOT EXISTS passport_org_link_org_idx ON passport_organization_links(organization_id, created_at);

CREATE TABLE IF NOT EXISTS passport_records (
  id TEXT PRIMARY KEY NOT NULL,
  passport_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  record_type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  start_date TEXT,
  end_date TEXT,
  status TEXT NOT NULL DEFAULT 'recorded',
  issued_by_email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS passport_records_subject_idx ON passport_records(passport_id, created_at);
CREATE INDEX IF NOT EXISTS passport_records_issuer_idx ON passport_records(organization_id, created_at);

CREATE TABLE IF NOT EXISTS passport_certifications (
  id TEXT PRIMARY KEY NOT NULL,
  passport_id TEXT NOT NULL,
  owner_email TEXT NOT NULL,
  name TEXT NOT NULL,
  issuer TEXT NOT NULL DEFAULT '',
  issue_date TEXT,
  expiry_date TEXT,
  credential_url TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS passport_certs_subject_idx ON passport_certifications(passport_id, created_at);
CREATE INDEX IF NOT EXISTS passport_certs_owner_idx ON passport_certifications(owner_email, created_at);

CREATE TABLE IF NOT EXISTS passport_audit_events (
  id TEXT PRIMARY KEY NOT NULL,
  passport_id TEXT,
  organization_id TEXT,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target_id TEXT,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS passport_audit_subject_idx ON passport_audit_events(passport_id, created_at);
CREATE INDEX IF NOT EXISTS passport_audit_org_idx ON passport_audit_events(organization_id, created_at);
