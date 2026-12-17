import { isBusinessRecordType } from './business-record-types.mjs';

function fieldValue(row, field) {
  if (typeof field !== 'string') return undefined;
  return field.split('.').reduce((value, part) => value?.[part], row);
}

function matches(row, filter) {
  const actual = fieldValue(row, filter?.field);
  const value = filter?.value;
  switch (filter?.op) {
    case 'eq': return actual === value;
    case 'neq': return actual !== value;
    case 'gt': return actual != null && actual > value;
    case 'gte': return actual != null && actual >= value;
    case 'lt': return actual != null && actual < value;
    case 'lte': return actual != null && actual <= value;
    case 'in': return Array.isArray(value) && value.includes(actual);
    case 'is': return value === null ? actual == null : actual === value;
    default: return false;
  }
}

function sortRows(rows, orders) {
  for (const order of [...(Array.isArray(orders) ? orders : [])].reverse()) {
    rows.sort((left, right) => {
      if (!order?.field) return 0;
      const a = fieldValue(left, order.field);
      const b = fieldValue(right, order.field);
      const comparison = a == null ? (b == null ? 0 : -1) : b == null ? 1 : a < b ? -1 : a > b ? 1 : 0;
      return order.ascending === false ? -comparison : comparison;
    });
  }
  return rows;
}

export function createTenantBusinessApi(store) {
  return Object.freeze({
    async handleQuery(context, body) {
      const recordType = String(body?.table || '');
      if (!isBusinessRecordType(recordType)) throw Object.assign(new Error(`Unknown tenant record type: ${recordType}`), { status: 400, code: 'unknown_record_type' });
      if (body?.action !== undefined && body.action !== 'select') {
        throw Object.assign(new Error('Tenant business writes are not enabled until workflow migration is complete.'), { status: 503, code: 'tenant_business_write_disabled' });
      }

      return store.transaction(context, async (records) => {
        let rows = await records.list(recordType);
        const filters = Array.isArray(body?.filters) ? body.filters : [];
        rows = rows.filter((row) => filters.every((filter) => matches(row, filter)));
        rows = sortRows([...rows], body?.orders);
        if (body?.limit != null) rows = rows.slice(0, Math.max(0, Number(body.limit) || 0));
        if (body?.single === 'single' && rows.length !== 1) {
          throw Object.assign(new Error(`Expected one ${recordType} record, found ${rows.length}.`), { status: 400, code: 'single_record_mismatch' });
        }
        if (body?.single === 'maybeSingle' && rows.length > 1) {
          throw Object.assign(new Error(`Expected at most one ${recordType} record.`), { status: 400, code: 'single_record_mismatch' });
        }
        if (body?.single === 'maybeSingle') return rows[0] ?? null;
        return rows;
      });
    },
  });
}
