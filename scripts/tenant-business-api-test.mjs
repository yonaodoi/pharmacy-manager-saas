import assert from 'node:assert/strict';
import { createTenantBusinessApi } from '../backend/tenant-business-api.mjs';

const settings = { id: 1, pharmacy_name: 'Northside' };
const products = [
  { id: 'p-2', name: 'Vitamin C', status: 'active', category_id: 'c-1' },
  { id: 'p-1', name: 'Paracetamol', status: 'inactive', category_id: 'c-1' },
];
const categories = [{ id: 'c-1', name: 'Analgesics', internal_note: 'private-not-selected' }];
const audits = [];
const store = {
  async transaction(context, operation) {
    assert.equal(context.tenantId, 'tenant-1');
    return operation({
      async list(type) {
        if (type === 'settings') return [settings];
        if (type === 'products') return products;
        return [];
      },
      async select(type, query = {}) {
        const available = type === 'settings' ? [settings] : type === 'products' ? products : type === 'categories' ? categories : [];
        let selected = available.filter((row) => (query.filters || []).every((filter) => {
          const value = row[filter.field];
          if (filter.op === 'eq') return value === filter.value;
          if (filter.op === 'is') return filter.value === null ? value == null : value === filter.value;
          if (filter.op === 'in') return filter.value.includes(value);
          return false;
        }));
        for (const order of [...(query.orders || [])].reverse()) {
          selected = [...selected].sort((a, b) => order.ascending === false
            ? String(b[order.field] || '').localeCompare(String(a[order.field] || ''))
            : String(a[order.field] || '').localeCompare(String(b[order.field] || '')));
        }
        return selected.slice(0, query.limit == null ? 500 : query.limit);
      },
      async put(type, id, row) {
        assert.equal(String(row.id), String(id), 'record key is aligned with its payload ID');
        const target = type === 'categories' ? categories : type === 'audit_log' ? audits : null;
        if (!target) throw new Error(`Unexpected write to ${type}`);
        const index = target.findIndex((entry) => String(entry.id) === String(id));
        if (index < 0) target.push(row);
        else target[index] = row;
        return row;
      },
    });
  },
};
const api = createTenantBusinessApi(store);

const selected = await api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, {
  table: 'products',
  action: 'select',
  filters: [{ op: 'eq', field: 'status', value: 'active' }],
  orders: [{ field: 'name', ascending: true }],
});
assert.deepEqual(selected, [products[0]]);

const limited = await api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, {
  table: 'products',
  action: 'select',
  limit: 1,
  orders: [{ field: 'name', ascending: true }],
});
assert.equal(limited.length, 1);
assert.equal(limited[0].name, 'Paracetamol');

const projected = await api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, {
  table: 'products',
  action: 'select',
  select: 'id,name,category(name)',
  filters: [{ op: 'eq', field: 'id', value: 'p-2' }],
});
assert.deepEqual(projected, [{ id: 'p-2', name: 'Vitamin C', category: { name: 'Analgesics' } }],
  'column and foreign-key relation projection match the existing query API shape');
await assert.rejects(
  api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, { table: 'local_users', action: 'select' }),
  (error) => error.status === 403 && error.code === 'private_record_type',
  'password-bearing local user records are not exposed through tenant queries',
);
await assert.rejects(
  api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, { table: 'products', action: 'insert', payload: {} }),
  (error) => error.status === 503 && error.code === 'tenant_business_write_disabled',
);
const insertedCategory = await api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, {
  table: 'categories',
  action: 'insert',
  payload: { name: '  Antibiotics  ', medicine_class: 'pom' },
  returning: true,
  select: 'id,name,medicine_class',
  single: 'single',
});
assert.equal(insertedCategory.name, 'Antibiotics');
assert.equal(insertedCategory.medicine_class, 'pom');
assert.equal(audits.at(-1).action, 'create');
await assert.rejects(
  api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, { table: 'categories', action: 'insert', payload: { name: 'antibiotics' } }),
  (error) => error.status === 409 && error.code === 'duplicate_category',
);
const changedCategory = await api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, {
  table: 'categories',
  action: 'update',
  filters: [{ op: 'eq', field: 'id', value: 'c-1' }],
  payload: { name: 'Pain relief' },
  returning: true,
  single: 'single',
});
assert.equal(changedCategory.name, 'Pain relief');
assert.equal(audits.at(-1).action, 'update');
await assert.rejects(
  api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, { table: 'categories', action: 'delete' }),
  (error) => error.status === 503 && error.code === 'tenant_business_write_disabled',
);
await assert.rejects(
  api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, { table: 'unknown', action: 'select' }),
  (error) => error.status === 400,
);
console.log('PASS tenant business API: owner-scoped reads, filters, sorting, limits, and fail-closed writes.');
