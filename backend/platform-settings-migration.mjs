import { readFile } from 'node:fs/promises';

const migrationUrl = new URL('../migrations/008_platform_settings.sql', import.meta.url);

async function platformSettingsSchemaReady(pool) {
  const result = await pool.query(
    `SELECT to_regclass('platform_settings') IS NOT NULL AS table_exists`,
  );
  return result.rows?.[0]?.table_exists === true;
}

export async function ensurePlatformSettingsSchema(pool) {
  if (await platformSettingsSchemaReady(pool)) return false;

  await pool.query(await readFile(migrationUrl, 'utf8'));

  if (!await platformSettingsSchemaReady(pool)) {
    throw new Error('The platform settings table is still missing after migration.');
  }
  return true;
}
