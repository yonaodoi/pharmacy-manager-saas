BEGIN;

CREATE UNIQUE INDEX tenant_business_records_category_name_uq
  ON tenant_business_records (
    tenant_id,
    lower(regexp_replace(btrim(data ->> 'name'), '\s+', ' ', 'g'))
  )
  WHERE record_type = 'categories' AND data ? 'name';

COMMIT;
