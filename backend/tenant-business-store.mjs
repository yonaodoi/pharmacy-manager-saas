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

function jsonPath(field) {
  if (typeof field !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)*$/.test(field)) {
    throw new Error('Unsupported pharmacy query field.');
  }
  return field.split('.');
}

function buildSelectQuery(recordType, query) {
  const clauses = ['record_type = $1'];
  const params = [recordType];
  const filters = Array.isArray(query.filters) ? query.filters : [];
  if (filters.length > 30) throw new Error('A pharmacy query may contain at most 30 filters.');

  for (const filter of filters) {
    const path = jsonPath(filter?.field);
    const pathParam = `$${params.push(path)}::text[]`;
    const column = `(data #> ${pathParam})`;
    const op = filter?.op;
    if (op === 'in') {
      if (!Array.isArray(filter.value) || filter.value.length > 100) throw new Error('A pharmacy in-filter must contain at most 100 values.');
      if (!filter.value.length) {
        clauses.push('false');
        continue;
      }
      const options = filter.value.map((value) => {
        const valueParam = `$${params.push(JSON.stringify(value))}::jsonb`;
        return `${column} = ${valueParam}`;
      });
      clauses.push(`(${options.join(' OR ')})`);
      continue;
    }

    const operators = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', is: '=' };
    const sqlOperator = operators[op];
    if (!sqlOperator) throw new Error('Unsupported pharmacy query filter.');
    const valueParam = `$${params.push(JSON.stringify(filter.value ?? null))}::jsonb`;
    if (op === 'is' && filter.value === null) clauses.push(`(${column} IS NULL OR ${column} = 'null'::jsonb)`);
    else if (op === 'neq') clauses.push(`COALESCE(${column}, 'null'::jsonb) ${sqlOperator} ${valueParam}`);
    else clauses.push(`${column} ${sqlOperator} ${valueParam}`);
  }

  const orders = Array.isArray(query.orders) ? query.orders : [];
  if (orders.length > 8) throw new Error('A pharmacy query may contain at most 8 sort fields.');
  const orderSql = orders.map((order) => {
    const path = jsonPath(order?.field);
    const pathParam = `$${params.push(path)}::text[]`;
    return `(data #> ${pathParam}) ${order.ascending === false ? 'DESC' : 'ASC'} NULLS LAST`;
  });
  const requestedLimit = query.limit == null ? 500 : Number(query.limit);
  if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 0) throw new Error('A pharmacy query limit must be a non-negative integer.');
  const limit = Math.min(requestedLimit, 5000);
  const limitParam = `$${params.push(limit)}`;
  const sql = `SELECT record_id, data FROM tenant_business_records
    WHERE ${clauses.join(' AND ')}
    ${orderSql.length ? `ORDER BY ${orderSql.join(', ')}` : 'ORDER BY record_id'}
    LIMIT ${limitParam}`;
  return { sql, params };
}

export function createTenantBusinessStore(pool) {
  return Object.freeze({
    transaction(context, operation) {
      if (typeof operation !== 'function') throw new Error('A tenant record operation is required.');
      return withTenantTransaction(pool, context, async (client) => {
        const records = Object.freeze({
          async list(recordType) {
            assertRecordType(recordType);
            if (['local_users', 'till_devices'].includes(recordType)) throw new Error('This record type is not available through the tenant business API.');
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
          async select(recordType, query = {}) {
            assertRecordType(recordType);
            if (['local_users', 'till_devices'].includes(recordType)) throw new Error('This record type is not available through the tenant business API.');
            const { sql, params } = buildSelectQuery(recordType, query);
            const result = await client.query(sql, params);
            return result.rows.map(({ record_id: id, data }) => {
              const normalizedId = normalizeRecordId(id);
              assertRecordData(normalizedId, data);
              return data;
            });
          },
          async get(recordType, recordId) {
            assertRecordType(recordType);
            if (['local_users', 'till_devices'].includes(recordType)) throw new Error('This record type is not available through the tenant business API.');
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
