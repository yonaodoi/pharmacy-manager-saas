import { readFile } from 'node:fs/promises';

const migrationUrl = new URL('../migrations/009_short_pharmacy_ids.sql', import.meta.url);

async function shortPharmacyIdSchemaReady(pool) {
  const result = await pool.query(
    `SELECT
       to_regclass('pharmacy_tenants') IS NOT NULL AS table_exists,
       to_regclass('pharmacy_tenant_number_seq') IS NOT NULL AS sequence_exists,
       to_regprocedure('pharmacy_tenant_prefix(text)') IS NOT NULL AS prefix_function_exists,
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'pharmacy_tenants'
           AND column_name = 'pharmacy_id'
           AND column_default IS NULL
       ) AS default_removed,
       NOT EXISTS (
         SELECT 1 FROM pharmacy_tenants
         WHERE pharmacy_id IS NULL OR pharmacy_id !~ '^[A-Z]{3}-[0-9]{4,}$'
       ) AS ids_ready`,
  );
  const schema = result.rows[0];
  return schema?.table_exists === true
    && schema.sequence_exists === true
    && schema.prefix_function_exists === true
    && schema.default_removed === true
    && schema.ids_ready === true;
}

export async function ensurePharmacyIdSchema(pool) {
  if (await shortPharmacyIdSchemaReady(pool)) return false;

  await pool.query(await readFile(migrationUrl, 'utf8'));

  if (!await shortPharmacyIdSchemaReady(pool)) {
    throw new Error('The short pharmacy ID sequence, function, or migrated IDs are still missing after migration.');
  }
  return true;
}
