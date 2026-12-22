import { readFile } from 'node:fs/promises';

const migrationUrl = new URL('../migrations/008_tenant_owner_password_resets.sql', import.meta.url);

async function passwordResetSchemaReady(pool) {
  const result = await pool.query(
    `SELECT
       to_regclass('tenant_owner_password_resets') IS NOT NULL AS table_exists,
       to_regclass('tenant_owner_password_resets_membership_idx') IS NOT NULL AS membership_index_exists,
       to_regclass('tenant_owner_password_resets_expiry_idx') IS NOT NULL AS expiry_index_exists`,
  );
  const schema = result.rows[0];
  return schema?.table_exists === true
    && schema.membership_index_exists === true
    && schema.expiry_index_exists === true;
}

export async function ensureTenantOwnerPasswordResetSchema(pool) {
  if (await passwordResetSchemaReady(pool)) return false;

  await pool.query(await readFile(migrationUrl, 'utf8'));

  if (!await passwordResetSchemaReady(pool)) {
    throw new Error('The tenant owner password reset table or its indexes are still missing after migration.');
  }
  return true;
}
