BEGIN;

-- Existing Pharmacy Manager records include numeric settings IDs and composite
-- external IDs, so the record key must not be constrained to PostgreSQL UUIDs.
ALTER TABLE tenant_business_records
  ALTER COLUMN record_id DROP DEFAULT;
ALTER TABLE tenant_business_records
  ALTER COLUMN record_id TYPE text USING record_id::text;
ALTER TABLE tenant_business_records
  RENAME COLUMN payload TO data;
ALTER TABLE tenant_business_records
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE tenant_business_records
  DROP CONSTRAINT tenant_business_records_pkey;
ALTER TABLE tenant_business_records
  ADD CONSTRAINT tenant_business_records_pkey
  PRIMARY KEY (tenant_id, record_type, record_id);
ALTER TABLE tenant_business_records
  ADD CONSTRAINT tenant_business_records_record_type_check
  CHECK (record_type ~ '^[a-z][a-z0-9_]{0,62}$');
ALTER TABLE tenant_business_records
  ADD CONSTRAINT tenant_business_records_record_id_check
  CHECK (length(record_id) BETWEEN 1 AND 255);
ALTER TABLE tenant_business_records
  ADD CONSTRAINT tenant_business_records_data_object_check
  CHECK (jsonb_typeof(data) = 'object');

CREATE INDEX tenant_business_records_tenant_updated_idx
  ON tenant_business_records (tenant_id, updated_at DESC);

ALTER TABLE tenant_business_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_business_records FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_business_records_isolation ON tenant_business_records;
CREATE POLICY tenant_business_records_isolation ON tenant_business_records
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

COMMIT;
