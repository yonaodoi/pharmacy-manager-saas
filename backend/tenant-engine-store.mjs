import { isBusinessRecordType } from './business-record-types.mjs';
import { withTenantTransaction } from './platform-control.mjs';

const WHOLESALE_RECORD_PREFIX = 'wholesale_';
function assertRecordType(recordType) {
  if (isBusinessRecordType(recordType)) return;
  if (typeof recordType === 'string' && recordType.startsWith(WHOLESALE_RECORD_PREFIX)
    && isBusinessRecordType(recordType.slice(WHOLESALE_RECORD_PREFIX.length))) return;
  throw new Error('Unsupported pharmacy record type.');
}

function normalizeRecordId(recordId) {
  const validType = typeof recordId === 'string' || (typeof recordId === 'number' && Number.isSafeInteger(recordId));
  if (!validType) throw new Error('A pharmacy record ID must be a string or safe integer.');
  const normalized = String(recordId);
  if (!normalized.trim() || normalized.length > 255 || normalized.includes('\0')) {
    throw new Error('A pharmacy record ID must contain 1 to 255 valid characters.');
  }
  return normalized;
}

function assertRecordData(recordId, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Pharmacy record data must be an object.');
  }
  if (String(data.id) !== recordId) throw new Error('The pharmacy record ID must match its stored data.');
}

/*
 * Trusted server-side record access for the hosted Pharmacy Manager engine.
 * Unlike the browser tenant business store, this adapter serves the complete set of
 * pharmacy tables (including local_users and till_devices) because the engine applies
 * staff permissions before any record leaves the server. Every operation runs inside
 * withTenantTransaction, which installs app.tenant_id for RLS and commits atomically.
 */
export function createTenantRecordStore(pool) {
  if (!pool) return null;
  return Object.freeze({
    async loadAll(context) {
      return withTenantTransaction(pool, context, async (client) => {
        const result = await client.query(
          `SELECT record_type, record_id, data
           FROM tenant_business_records
           ORDER BY record_type, record_id`,
        );
        return result.rows;
      });
    },

    async hasRecords(context) {
      return withTenantTransaction(pool, context, async (client) => {
        const result = await client.query('SELECT 1 FROM tenant_business_records LIMIT 1');
        return result.rowCount > 0;
      });
    },

    async applyChanges(context, { puts = [], dels = [] } = {}) {
      return withTenantTransaction(pool, context, async (client) => {
        for (const rec of puts) {
          assertRecordType(rec?.table);
          const id = normalizeRecordId(rec.id);
          assertRecordData(id, rec.data);
          await client.query(
            `INSERT INTO tenant_business_records (tenant_id, record_type, record_id, data)
             VALUES (current_setting('app.tenant_id', true)::uuid, $1, $2, $3::jsonb)
             ON CONFLICT (tenant_id, record_type, record_id)
             DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
            [rec.table, id, JSON.stringify(rec.data)],
          );
        }
        for (const key of dels) {
          const separator = String(key).indexOf(':');
          if (separator <= 0) continue;
          const table = String(key).slice(0, separator);
          const id = normalizeRecordId(String(key).slice(separator + 1));
          assertRecordType(table);
          await client.query(
            `DELETE FROM tenant_business_records
             WHERE record_type = $1 AND record_id = $2`,
            [table, id],
          );
        }
        return { puts: puts.length, dels: dels.length };
      });
    },
  });
}
