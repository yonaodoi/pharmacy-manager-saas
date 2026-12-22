BEGIN;

CREATE TABLE IF NOT EXISTS tenant_owner_password_resets (
  token_hash text PRIMARY KEY,
  membership_id uuid NOT NULL REFERENCES tenant_memberships(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tenant_owner_password_resets_membership_idx
  ON tenant_owner_password_resets (membership_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tenant_owner_password_resets_expiry_idx
  ON tenant_owner_password_resets (expires_at);

COMMIT;
