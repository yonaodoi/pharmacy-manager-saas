ALTER TABLE pharmacy_tenants ADD COLUMN IF NOT EXISTS subscription_expires_at timestamptz;

CREATE TABLE IF NOT EXISTS platform_subscription_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES pharmacy_tenants(id) ON DELETE CASCADE,
  label text NOT NULL DEFAULT 'Subscription access',
  token_prefix text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  expires_at timestamptz,
  created_by uuid REFERENCES platform_admins(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  last_used_at timestamptz
);
CREATE INDEX IF NOT EXISTS platform_subscription_tokens_tenant_idx
  ON platform_subscription_tokens (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS platform_subscription_tokens_status_idx
  ON platform_subscription_tokens (status, expires_at);
