BEGIN;

CREATE TABLE tenant_owner_credentials (
  membership_id uuid PRIMARY KEY REFERENCES tenant_memberships(id) ON DELETE CASCADE,
  password_salt text NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tenant_owner_sessions (
  token_hash text PRIMARY KEY,
  membership_id uuid NOT NULL REFERENCES tenant_memberships(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tenant_owner_sessions_expiry_idx ON tenant_owner_sessions (expires_at);
CREATE INDEX tenant_owner_sessions_membership_idx ON tenant_owner_sessions (membership_id);

CREATE TABLE tenant_auth_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  subject_hash text NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tenant_auth_attempts_subject_idx
  ON tenant_auth_attempts (subject_hash, attempted_at DESC);
CREATE INDEX tenant_auth_attempts_expiry_idx
  ON tenant_auth_attempts (attempted_at);

COMMIT;
