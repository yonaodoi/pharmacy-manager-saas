import assert from 'node:assert/strict';
import { createTenantBusinessApi } from '../backend/tenant-business-api.mjs';

const settings = { id: 1, pharmacy_name: 'Northside' };
const products = [
  { id: 'p-2', name: 'Vitamin C', status: 'active' },
  { id: 'p-1', name: 'Paracetamol', status: 'inactive' },
];
const store = {
  async transaction(context, operation) {
    assert.equal(context.tenantId, 'tenant-1');
    return operation({
      async list(type) {
        if (type === 'settings') return [settings];
        if (type === 'products') return products;
        return [];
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

await assert.rejects(
  api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, { table: 'products', action: 'insert', payload: {} }),
  (error) => error.status === 503 && error.code === 'tenant_business_write_disabled',
);
await assert.rejects(
  api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, { table: 'unknown', action: 'select' }),
  (error) => error.status === 400,
);
console.log('PASS tenant business API: owner-scoped reads, filters, sorting, limits, and fail-closed writes.');
