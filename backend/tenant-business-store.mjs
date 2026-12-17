import { isBusinessRecordType } from './business-record-types.mjs';
import { withTenantTransaction } from './platform-control.mjs';

function assertRecordType(recordType) {
  if (!isBusinessRecordType(recordType)) throw new Error('Unsupported pharmacy record type.');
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

export function createTenantBusinessStore(pool) {
  return Object.freeze({
    transaction(context, operation) {
      if (typeof operation !== 'function') throw new Error('A tenant record operation is required.');
      return withTenantTransaction(pool, context, async (client) => {
        const records = Object.freeze({
          async list(recordType) {
            assertRecordType(recordType);
            const result = await client.query(
              `SELECT record_id, data FROM tenant_business_records
               WHERE record_type = $1 ORDER BY record_id`,
              [recordType],
            );
            return result.rows.map(({ record_id: id, data }) => {
              const normalizedId = normalizeRecordId(id);
              assertRecordData(normalizedId, data);
              return data;
            });
          },
          async get(recordType, recordId) {
            assertRecordType(recordType);
            const id = normalizeRecordId(recordId);
            const result = await client.query(
              `SELECT data FROM tenant_business_records
               WHERE record_type = $1 AND record_id = $2`,
              [recordType, id],
            );
            if (!result.rows[0]) return null;
            assertRecordData(id, result.rows[0].data);
            return result.rows[0].data;
          },
          async put(recordType, recordId, data) {
            assertRecordType(recordType);
            const id = normalizeRecordId(recordId);
            assertRecordData(id, data);
            const result = await client.query(
              `INSERT INTO tenant_business_records (tenant_id, record_type, record_id, data)
               VALUES (current_setting('app.tenant_id', true)::uuid, $1, $2, $3::jsonb)
               ON CONFLICT (tenant_id, record_type, record_id)
               DO UPDATE SET data = EXCLUDED.data, updated_at = now()
               RETURNING data`,
              [recordType, id, JSON.stringify(data)],
            );
            return result.rows[0].data;
          },
          async delete(recordType, recordId) {
            assertRecordType(recordType);
            const id = normalizeRecordId(recordId);
            const result = await client.query(
              `DELETE FROM tenant_business_records
               WHERE record_type = $1 AND record_id = $2 RETURNING record_id`,
              [recordType, id],
            );
            return result.rowCount > 0;
          },
        });
        return operation(records);
      });
    },
  });
}
