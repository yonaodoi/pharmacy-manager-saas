#!/usr/bin/env node
/**
 * Grants the hosted app's database account access to the tenant tables.
 *
 * Run this when the owner workspace says:
 *   "Tenant business storage permissions are not set up."
 *
 * Usage (from the repository folder):
 *   node scripts/grant-tenant-db-access.mjs \
 *     --admin-url="<Render Postgres External Database URL (owner)>" \
 *     --runtime-url="<the DATABASE_URL used by the pharmacy-manager service>"
 *
 * Both URLs are secrets: the runtime URL is only used to read the account name,
 * and neither value is printed.
 */
import pg from 'pg';

function parseArgs(argv) {
  const args = {};
  for (const arg of argv) {
    const match = /^--([^=]+)=(.*)$/s.exec(arg);
    if (match) args[match[1]] = match[2];
  }
  return args;
}

function roleFromUrl(connectionString) {
  try {
    return decodeURIComponent(new URL(connectionString).username);
  } catch {
    return '';
  }
}

function quoteIdentifier(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function clientOptions(connectionString) {
  const options = { connectionString };
  let host = '';
  try {
    host = new URL(connectionString).hostname;
  } catch {
    return options;
  }
  if (host.endsWith('.render.com') || /[?&]sslmode=(require|verify-ca|verify-full)/.test(connectionString)) {
    options.ssl = { rejectUnauthorized: false };
  }
  return options;
}

const args = parseArgs(process.argv.slice(2));
const adminUrl = args['admin-url'] || process.env.PLATFORM_DB_ADMIN_URL || '';
const runtimeUrl = args['runtime-url'] || process.env.DATABASE_URL || '';
if (!adminUrl || !runtimeUrl) {
  console.error('Usage: node scripts/grant-tenant-db-access.mjs --admin-url="<owner connection string>" --runtime-url="<app connection string>"');
  process.exit(1);
}
const role = roleFromUrl(runtimeUrl);
if (!role) {
  console.error('The runtime URL does not contain a database user name.');
  process.exit(1);
}

const admin = new pg.Client(clientOptions(adminUrl));
try {
  await admin.connect();
  const exists = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
  if (!exists.rowCount) {
    throw new Error(`The database role "${role}" does not exist on this server. Check that both URLs belong to the same database.`);
  }
  const ident = quoteIdentifier(role);
  await admin.query('BEGIN');
  await admin.query(`GRANT USAGE ON SCHEMA public TO ${ident}`);
  await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${ident}`);
  await admin.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${ident}`);
  await admin.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${ident}`);
  await admin.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${ident}`);
  await admin.query('COMMIT');
  console.log(`Granted table access to "${role}".`);

  const check = await admin.query(
    `SELECT has_schema_privilege($1, 'public', 'USAGE') AS schema_ok,
            has_table_privilege($1, 'tenant_business_records', 'SELECT') AS can_read,
            has_table_privilege($1, 'tenant_business_records', 'INSERT') AS can_write`,
    [role],
  );
  const { schema_ok: schemaOk, can_read: canRead, can_write: canWrite } = check.rows[0];
  console.log(`Verified: schema ${schemaOk ? 'ok' : 'missing'}, read ${canRead ? 'ok' : 'missing'}, write ${canWrite ? 'ok' : 'missing'}.`);
  if (!schemaOk || !canRead || !canWrite) {
    throw new Error('Some permissions are still missing. Check that the admin URL belongs to the database owner.');
  }
  console.log('Open /tenant again and press Refresh.');
} catch (error) {
  await admin.query('ROLLBACK').catch(() => undefined);
  console.error(`Could not grant access: ${error.message}`);
  process.exitCode = 1;
} finally {
  await admin.end().catch(() => undefined);
}
