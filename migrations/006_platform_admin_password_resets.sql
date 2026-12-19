BEGIN;

CREATE TABLE IF NOT EXISTS platform_admin_password_resets (
  token_hash text PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES platform_admins(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_admin_password_resets_admin_idx
  ON platform_admin_password_resets (admin_id, created_at DESC);
CREATE INDEX IF NOT EXISTS platform_admin_password_resets_expiry_idx
  ON platform_admin_password_resets (expires_at);

COMMIT;
