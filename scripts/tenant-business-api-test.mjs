import assert from 'node:assert/strict';
import { createTenantBusinessApi } from '../backend/tenant-business-api.mjs';

const settings = { id: 1, pharmacy_name: 'Northside' };
const products = [
  { id: 'p-2', name: 'Vitamin C', status: 'active', category_id: 'c-1' },
  { id: 'p-1', name: 'Paracetamol', status: 'inactive', category_id: 'c-1' },
];
const categories = [{ id: 'c-1', name: 'Analgesics', internal_note: 'private-not-selected' }];
const batches = [];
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
        const available = type === 'settings' ? [settings]
          : type === 'products' ? products
            : type === 'categories' ? categories
              : type === 'batches' ? batches
                : [];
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
        const target = type === 'categories' ? categories
          : type === 'products' ? products
            : type === 'batches' ? batches
              : type === 'audit_log' ? audits
                : null;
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
  api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, { table: 'products', action: 'insert', payload: { name: '  ' } }),
  (error) => error.status === 400 && /Product name is required/.test(error.message),
);
await assert.rejects(
  api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, { table: 'products', action: 'insert', payload: { name: 'Zinc', category_id: 'missing' } }),
  (error) => error.status === 400 && /existing category/.test(error.message),
);
const insertedProduct = await api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, {
  table: 'products',
  action: 'insert',
  payload: { name: '  Paracetamol  500mg ', category_id: 'c-1', base_unit: 'tablet', sell_price: 500, min_stock: 20, track_expiry: true },
  returning: true,
  select: 'id,name,base_unit,sell_unit,sell_price,min_stock,status,category(name)',
  single: 'single',
});
assert.equal(insertedProduct.name, 'Paracetamol 500mg');
assert.equal(insertedProduct.base_unit, 'tablet');
assert.equal(insertedProduct.sell_unit, 'tablet');
assert.equal(insertedProduct.sell_price, 500);
assert.equal(insertedProduct.min_stock, 20);
assert.equal(insertedProduct.status, 'active');
assert.equal(insertedProduct.category.name, 'Analgesics');
assert.equal(audits.at(-1).entity, 'products');
assert.equal(audits.at(-1).action, 'create');
await assert.rejects(
  api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, { table: 'products', action: 'insert', payload: { name: 'Bad price', sell_price: -1 } }),
  (error) => error.status === 400 && /Selling price/.test(error.message),
);
const updatedProduct = await api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, {
  table: 'products',
  action: 'update',
  filters: [{ op: 'eq', field: 'id', value: insertedProduct.id }],
  payload: { sell_price: 650, min_stock: 10, status: 'inactive' },
  returning: true,
  single: 'single',
});
assert.equal(updatedProduct.sell_price, 650);
assert.equal(updatedProduct.min_stock, 10);
assert.equal(updatedProduct.status, 'inactive');
assert.equal(updatedProduct.name, 'Paracetamol 500mg');
assert.equal(audits.at(-1).entity, 'products');
assert.equal(audits.at(-1).action, 'update');
const insertedBatch = await api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, {
  table: 'batches',
  action: 'insert',
  payload: { product_id: insertedProduct.id, quantity_base: 120, expiry_date: '2027-03-31', batch_no: 'LOT-1', purchase_cost: 320 },
  returning: true,
  select: 'id,product_id,quantity_base,expiry_date,batch_no,status',
  single: 'single',
});
assert.equal(insertedBatch.product_id, insertedProduct.id);
assert.equal(insertedBatch.quantity_base, 120);
assert.equal(insertedBatch.expiry_date, '2027-03-31');
assert.equal(insertedBatch.status, 'active');
await assert.rejects(
  api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, { table: 'batches', action: 'insert', payload: { product_id: insertedProduct.id, quantity_base: 5 } }),
  (error) => error.status === 400 && /expiry date/.test(error.message),
);
await assert.rejects(
  api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, { table: 'batches', action: 'insert', payload: { product_id: 'missing', quantity_base: 5, expiry_date: '2027-01-01' } }),
  (error) => error.status === 400 && /existing product/.test(error.message),
);
await assert.rejects(
  api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, { table: 'batches', action: 'insert', payload: { product_id: insertedProduct.id, quantity_base: 0, expiry_date: '2027-01-01' } }),
  (error) => error.status === 400 && /greater than zero/.test(error.message),
);
await assert.rejects(
  api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, { table: 'products', action: 'delete', filters: [{ op: 'eq', field: 'id', value: 'p-1' }] }),
  (error) => error.status === 503 && error.code === 'tenant_business_write_disabled',
);
await assert.rejects(
  api.handleQuery({ tenantId: 'tenant-1', userId: 'owner-1' }, { table: 'suppliers', action: 'insert', payload: {} }),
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
