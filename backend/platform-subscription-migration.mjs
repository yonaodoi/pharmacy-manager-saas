import { readFile } from 'node:fs/promises';

const migrationUrl = new URL('../migrations/007_platform_subscription_tokens.sql', import.meta.url);

async function subscriptionSchemaReady(pool) {
  const result = await pool.query(
    `SELECT
       to_regclass('platform_subscription_tokens') IS NOT NULL AS table_exists,
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'pharmacy_tenants'
           AND column_name = 'subscription_expires_at'
       ) AS expiry_column_exists`,
  );
  const schema = result.rows[0];
  return schema?.table_exists === true && schema?.expiry_column_exists === true;
}

export async function ensurePlatformSubscriptionSchema(pool) {
  if (await subscriptionSchemaReady(pool)) return false;
  await pool.query(await readFile(migrationUrl, 'utf8'));
  if (!await subscriptionSchemaReady(pool)) {
    throw new Error('The subscription token schema is still missing after migration.');
  }
  return true;
}
