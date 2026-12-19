import { readFile } from 'node:fs/promises';

const migrationUrl = new URL('../migrations/006_platform_admin_password_resets.sql', import.meta.url);

async function passwordResetSchemaReady(pool) {
  const result = await pool.query(
    `SELECT
       to_regclass('platform_admin_password_resets') IS NOT NULL AS table_exists,
       to_regclass('platform_admin_password_resets_admin_idx') IS NOT NULL AS admin_index_exists,
       to_regclass('platform_admin_password_resets_expiry_idx') IS NOT NULL AS expiry_index_exists`,
  );
  const schema = result.rows[0];
  return schema?.table_exists === true
    && schema.admin_index_exists === true
    && schema.expiry_index_exists === true;
}

export async function ensurePlatformAdminPasswordResetSchema(pool) {
  if (await passwordResetSchemaReady(pool)) return false;

  await pool.query(await readFile(migrationUrl, 'utf8'));

  if (!await passwordResetSchemaReady(pool)) {
    throw new Error('The password reset table or its indexes are still missing after migration.');
  }
  return true;
}
