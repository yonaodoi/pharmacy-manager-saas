BEGIN;

ALTER TABLE pharmacy_tenants
  ADD COLUMN IF NOT EXISTS pharmacy_id text;
UPDATE pharmacy_tenants
SET pharmacy_id = 'PH-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16))
WHERE pharmacy_id IS NULL;
ALTER TABLE pharmacy_tenants
  ALTER COLUMN pharmacy_id SET DEFAULT ('PH-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16))),
  ALTER COLUMN pharmacy_id SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS pharmacy_tenants_pharmacy_id_uq
  ON pharmacy_tenants (pharmacy_id);

ALTER TABLE tenant_memberships
  ADD COLUMN IF NOT EXISTS username text;
UPDATE tenant_memberships
SET username = left(
  lower(regexp_replace(split_part(email, '@', 1), '[^a-z0-9._-]+', '-', 'g')),
  30
)
WHERE username IS NULL;
UPDATE tenant_memberships
SET username = coalesce(nullif(btrim(username, '._-'), ''), 'owner')
WHERE username IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS tenant_memberships_tenant_username_uq
  ON tenant_memberships (tenant_id, lower(username));

COMMIT;
