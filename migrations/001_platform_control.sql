CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS platform_admins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_salt text NOT NULL,
  password_hash text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform_admin_sessions (
  token_hash text PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES platform_admins(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_admin_sessions_expiry_idx ON platform_admin_sessions (expires_at);

CREATE TABLE IF NOT EXISTS platform_auth_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  subject_hash text NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_auth_attempts_subject_idx
  ON platform_auth_attempts (subject_hash, attempted_at DESC);
CREATE INDEX IF NOT EXISTS platform_auth_attempts_expiry_idx
  ON platform_auth_attempts (attempted_at);

CREATE TABLE IF NOT EXISTS pharmacy_tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'provisioning'
    CHECK (status IN ('provisioning', 'active', 'suspended')),
  plan_code text NOT NULL DEFAULT 'trial',
  subscription_status text NOT NULL DEFAULT 'trial',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tenant_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES pharmacy_tenants(id) ON DELETE CASCADE,
  email text NOT NULL,
  display_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner')),
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'suspended')),
  invite_token_hash text UNIQUE,
  invite_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email)
);
CREATE UNIQUE INDEX IF NOT EXISTS tenant_memberships_one_owner_idx
  ON tenant_memberships (tenant_id) WHERE role = 'owner';
CREATE INDEX IF NOT EXISTS tenant_memberships_email_idx ON tenant_memberships (lower(email));

CREATE TABLE IF NOT EXISTS platform_activity (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id uuid REFERENCES platform_admins(id) ON DELETE SET NULL,
  tenant_id uuid REFERENCES pharmacy_tenants(id) ON DELETE SET NULL,
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_activity_created_idx ON platform_activity (created_at DESC);
CREATE INDEX IF NOT EXISTS platform_activity_tenant_idx ON platform_activity (tenant_id, created_at DESC);

-- This initial shape is evolved into a tenant-scoped record store by migration 002.
-- The existing JSON store is not migrated to it by these migrations.
CREATE TABLE IF NOT EXISTS tenant_business_records (
  tenant_id uuid NOT NULL REFERENCES pharmacy_tenants(id) ON DELETE CASCADE,
  record_id uuid NOT NULL DEFAULT gen_random_uuid(),
  record_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, record_id)
);
ALTER TABLE tenant_business_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_business_records FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_business_records_isolation ON tenant_business_records;
CREATE POLICY tenant_business_records_isolation ON tenant_business_records
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
