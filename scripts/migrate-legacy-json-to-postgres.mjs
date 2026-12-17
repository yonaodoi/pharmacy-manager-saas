import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import pg from 'pg';
import { parseLegacyBackup, parseMigrationArguments } from './legacy-migration-core.mjs';

const { Pool } = pg;

async function main() {
  const options = parseMigrationArguments(process.argv.slice(2));
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before running the legacy migration.');
  const file = path.resolve(options.file);
  if (!fs.existsSync(file)) throw new Error(`Legacy JSON file not found: ${file}`);
  const records = parseLegacyBackup(JSON.parse(fs.readFileSync(file, 'utf8')));

  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tenant = await client.query(
      `SELECT id, slug, name, status FROM pharmacy_tenants
       WHERE slug = $1 FOR SHARE`,
      [options.tenantSlug],
    );
    if (!tenant.rowCount) throw new Error(`Tenant slug ${options.tenantSlug} does not exist.`);
    if (tenant.rows[0].status === 'suspended') throw new Error('Suspended tenants cannot receive migrated data.');

    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.rows[0].id]);
    let existing = 0;
    for (const record of records) {
      const found = await client.query(
        `SELECT 1 FROM tenant_business_records
         WHERE record_type = $1 AND record_id = $2`,
        [record.recordType, record.recordId],
      );
      if (found.rowCount) existing += 1;
      if (options.apply) {
        await client.query(
          `INSERT INTO tenant_business_records (tenant_id, record_type, record_id, data)
           VALUES ($1, $2, $3, $4::jsonb)
           ON CONFLICT (tenant_id, record_type, record_id) DO NOTHING`,
          [tenant.rows[0].id, record.recordType, record.recordId, JSON.stringify(record.data)],
        );
      }
    }
    await client.query('COMMIT');
    console.log(JSON.stringify({
      tenant: tenant.rows[0],
      mode: options.apply ? 'applied' : 'dry-run',
      records: records.length,
      existing,
      inserted: options.apply ? Math.max(0, records.length - existing) : 0,
      conflictPolicy: 'existing tenant records were not overwritten',
    }, null, 2));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
