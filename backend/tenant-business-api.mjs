import crypto from 'node:crypto';
import { isBusinessRecordType } from './business-record-types.mjs';

const PRIVATE_RECORD_TYPES = new Set(['local_users', 'till_devices']);
const WRITABLE_RECORD_TYPES = new Set(['categories', 'products', 'batches']);
const CATEGORY_FIELDS = new Set(['name', 'medicine_class']);
const MEDICINE_CLASSES = new Set(['otc', 'pom', 'mixed']);
const PRODUCT_FIELDS = new Set([
  'name', 'generic_name', 'brand_name', 'category_id', 'base_unit', 'sell_unit', 'purchase_unit',
  'purchase_price', 'sell_price', 'min_stock', 'track_expiry', 'track_batch', 'track_manufacture_date',
  'item_type', 'status', 'prescription', 'controlled', 'is_otc',
]);
const PRODUCT_STATUSES = new Set(['active', 'inactive', 'blocked', 'discontinued']);
const ITEM_TYPES = new Set(['medicine', 'supply', 'device', 'cosmetic', 'other']);
const BATCH_FIELDS = new Set(['product_id', 'batch_no', 'manufacture_date', 'expiry_date', 'quantity_base', 'purchase_cost', 'received_at']);
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const RELATIONS = {
  products: { category: { table: 'categories', fk: 'category_id' }, supplier: { table: 'suppliers', fk: 'supplier_id' } },
  batches: { product: { table: 'products', fk: 'product_id' }, supplier: { table: 'suppliers', fk: 'supplier_id' } },
  sales: { customer: { table: 'customers', fk: 'customer_id' }, sale_items: { table: 'sale_items', fk: 'sale_id', many: true }, sale_payments: { table: 'sale_payments', fk: 'sale_id', many: true }, served_by_profile: { table: 'profiles', fk: 'served_by' } },
  purchases: { supplier: { table: 'suppliers', fk: 'supplier_id' }, purchase_items: { table: 'purchase_items', fk: 'purchase_id', many: true } },
  purchase_items: { product: { table: 'products', fk: 'product_id' } },
  sale_items: { product: { table: 'products', fk: 'product_id' }, batch: { table: 'batches', fk: 'batch_id' }, sale: { table: 'sales', fk: 'sale_id' } },
  sale_payments: { sale: { table: 'sales', fk: 'sale_id' } },
  stocktakes: { stocktake_items: { table: 'stocktake_items', fk: 'stocktake_id', many: true } },
  stocktake_items: { product: { table: 'products', fk: 'product_id' } },
  journal_entries: { account: { table: 'accounts', fk: 'account_id' } },
  financing_movements: { party: { table: 'financing_parties', fk: 'party_id' } },
  audit_log: { actor: { table: 'profiles', fk: 'user_id' } },
  customer_payments: { customer: { table: 'customers', fk: 'customer_id' } },
  supplier_payments: { supplier: { table: 'suppliers', fk: 'supplier_id' } },
  stock_ledger: { product: { table: 'products', fk: 'product_id' }, batch: { table: 'batches', fk: 'batch_id' } },
};

function splitSelections(selection) {
  const tokens = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < selection.length; index += 1) {
    if (selection[index] === '(') depth += 1;
    if (selection[index] === ')') depth -= 1;
    if (selection[index] === ',' && depth === 0) {
      tokens.push(selection.slice(start, index).trim());
      start = index + 1;
    }
  }
  tokens.push(selection.slice(start).trim());
  return tokens.filter(Boolean);
}

function parseRelation(token) {
  const match = /^([\w]+)(?::([\w]+))?\((.*)\)$/s.exec(token);
  return match ? { alias: match[1], table: match[2] || match[1], fields: match[3] || '*' } : null;
}

function safeRecord(value) {
  if (Array.isArray(value)) return value.map(safeRecord);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !/^(?:password_hash|password_salt|token_hash|invite_token_hash)$/i.test(key))
    .map(([key, item]) => [key, safeRecord(item)]));
}

async function projectRow(row, recordType, selection, records, cache, depth = 0) {
  if (!row) return null;
  if (depth > 4) throw Object.assign(new Error('Tenant query relationship depth exceeds the supported limit.'), { status: 400, code: 'relation_depth_exceeded' });
  if (selection.trim() === '*') return safeRecord(row);
  const output = {};
  for (const token of splitSelections(selection)) {
    const relation = parseRelation(token);
    if (!relation) {
      if (Object.prototype.hasOwnProperty.call(row, token)) output[token] = safeRecord(row[token]);
      continue;
    }
    if (PRIVATE_RECORD_TYPES.has(relation.table)) throw Object.assign(new Error('This related record type is not available through the tenant business API.'), { status: 403, code: 'private_record_type' });
    const metadata = RELATIONS[recordType]?.[relation.alias] || RELATIONS[recordType]?.[relation.table];
    if (!metadata || (relation.table !== relation.alias && metadata.table !== relation.table)) {
      output[relation.alias] = metadata?.many ? [] : null;
      continue;
    }
    if (!cache.has(metadata.table)) cache.set(metadata.table, await records.select(metadata.table, { limit: 5000 }));
    const relatedRows = cache.get(metadata.table);
    if (metadata.many) {
      output[relation.alias] = await Promise.all(
        relatedRows.filter((related) => related[metadata.fk] === row.id)
          .map((related) => projectRow(related, metadata.table, relation.fields, records, cache, depth + 1)),
      );
    } else {
      const foreignId = row[metadata.fk];
      const related = foreignId == null ? null : relatedRows.find((candidate) => candidate.id === foreignId);
      output[relation.alias] = await projectRow(related, metadata.table, relation.fields, records, cache, depth + 1);
    }
  }
  return output;
}

function queryError(message, code = 'invalid_tenant_query', status = 400) {
  return Object.assign(new Error(message), { status, code });
}

function categoryName(value) {
  if (typeof value !== 'string') throw queryError('A category name is required.');
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name || name.length > 120) throw queryError('A category name must contain 1 to 120 characters.');
  return name;
}

function validateCategoryFields(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw queryError('Category data must be an object.');
  const unsupported = Object.keys(value).filter((key) => !CATEGORY_FIELDS.has(key) && !['id', 'created_at', 'updated_at'].includes(key));
  if (unsupported.length) throw queryError(`Unsupported category field: ${unsupported[0]}.`);
  const result = {};
  if (Object.prototype.hasOwnProperty.call(value, 'name')) result.name = categoryName(value.name);
  if (Object.prototype.hasOwnProperty.call(value, 'medicine_class')) {
    if (!MEDICINE_CLASSES.has(value.medicine_class)) throw queryError('Medicine class must be OTC, POM, or mixed.');
    result.medicine_class = value.medicine_class;
  }
  if (!Object.keys(result).length) throw queryError('Provide a category name or medicine class to save.');
  return result;
}

function textValue(value, label, { max = 120, required = false } = {}) {
  if (value == null || value === '') {
    if (required) throw queryError(`${label} is required.`);
    return null;
  }
  if (typeof value !== 'string') throw queryError(`${label} must be text.`);
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text) {
    if (required) throw queryError(`${label} is required.`);
    return null;
  }
  if (text.length > max) throw queryError(`${label} must be at most ${max} characters.`);
  return text;
}

function numberValue(value, label, { min = 0, required = false } = {}) {
  if (value == null || value === '') {
    if (required) throw queryError(`${label} is required.`);
    return null;
  }
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number) || number < min) throw queryError(`${label} must be a number of at least ${min}.`);
  return number;
}

function dateValue(value, label) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) throw queryError(`${label} must be a date like 2026-12-31.`);
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw queryError(`${label} is not a valid date.`);
  return value;
}

function validateProductFields(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw queryError('Product data must be an object.');
  const unsupported = Object.keys(value).filter((key) => !PRODUCT_FIELDS.has(key) && !['id', 'created_at', 'updated_at'].includes(key));
  if (unsupported.length) throw queryError(`Unsupported product field: ${unsupported[0]}.`);
  const has = (key) => Object.prototype.hasOwnProperty.call(value, key);
  const result = {};
  if (has('name')) result.name = textValue(value.name, 'Product name', { max: 200, required: true });
  for (const [key, label, max] of [
    ['generic_name', 'Generic name', 200], ['brand_name', 'Brand name', 160],
    ['base_unit', 'Base unit', 30], ['sell_unit', 'Selling unit', 30], ['purchase_unit', 'Purchase unit', 30],
  ]) {
    if (has(key)) result[key] = textValue(value[key], label, { max });
  }
  if (has('category_id')) {
    if (value.category_id == null || value.category_id === '') result.category_id = null;
    else if (typeof value.category_id === 'string' && value.category_id.length <= 255) result.category_id = value.category_id;
    else throw queryError('Choose a valid category.');
  }
  for (const [key, label] of [['purchase_price', 'Purchase price'], ['sell_price', 'Selling price'], ['min_stock', 'Minimum stock']]) {
    if (has(key)) result[key] = numberValue(value[key], label, { min: 0 });
  }
  for (const [key, label] of [
    ['track_expiry', 'Track expiry'], ['track_batch', 'Track batch'], ['track_manufacture_date', 'Track manufacture date'],
    ['prescription', 'Prescription only'], ['controlled', 'Controlled medicine'], ['is_otc', 'Over the counter'],
  ]) {
    if (has(key)) {
      if (typeof value[key] !== 'boolean') throw queryError(`${label} must be true or false.`);
      result[key] = value[key];
    }
  }
  if (has('item_type')) {
    if (!ITEM_TYPES.has(value.item_type)) throw queryError('Choose a valid item type.');
    result.item_type = value.item_type;
  }
  if (has('status')) {
    if (!PRODUCT_STATUSES.has(value.status)) throw queryError('Choose a valid product status.');
    result.status = value.status;
  }
  if (!Object.keys(result).length) throw queryError('Provide product details to save.');
  return result;
}

function buildNewProduct(id, fields) {
  const now = new Date().toISOString();
  const baseUnit = fields.base_unit || 'unit';
  const trackExpiry = fields.track_expiry ?? true;
  return {
    id,
    name: fields.name,
    generic_name: fields.generic_name ?? null,
    brand_name: fields.brand_name ?? null,
    category_id: fields.category_id ?? null,
    base_unit: baseUnit,
    sell_unit: fields.sell_unit || baseUnit,
    purchase_unit: fields.purchase_unit || baseUnit,
    sell_to_base: 1,
    purchase_to_base: 1,
    purchase_price: fields.purchase_price ?? 0,
    sell_price: fields.sell_price ?? 0,
    min_stock: fields.min_stock ?? 0,
    reorder_qty: 0,
    track_expiry: trackExpiry,
    track_batch: fields.track_batch ?? trackExpiry,
    track_manufacture_date: fields.track_manufacture_date ?? trackExpiry,
    item_type: fields.item_type || 'medicine',
    status: fields.status || 'active',
    prescription: fields.prescription ?? false,
    controlled: fields.controlled ?? false,
    is_otc: fields.is_otc ?? !(fields.prescription ?? false),
    created_at: now,
    updated_at: now,
  };
}

function validateBatchFields(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw queryError('Stock batch data must be an object.');
  const unsupported = Object.keys(value).filter((key) => !BATCH_FIELDS.has(key) && !['id', 'created_at'].includes(key));
  if (unsupported.length) throw queryError(`Unsupported stock batch field: ${unsupported[0]}.`);
  const productId = value.product_id;
  if (typeof productId !== 'string' || !productId.trim() || productId.length > 255) throw queryError('Choose a product for this stock.');
  const quantity = numberValue(value.quantity_base, 'Quantity', { min: 0, required: true });
  if (!(quantity > 0)) throw queryError('Quantity must be greater than zero.');
  return {
    product_id: productId,
    batch_no: textValue(value.batch_no, 'Batch number', { max: 60 }) || '',
    manufacture_date: dateValue(value.manufacture_date, 'Manufacture date'),
    expiry_date: dateValue(value.expiry_date, 'Expiry date'),
    quantity_base: quantity,
    purchase_cost: numberValue(value.purchase_cost, 'Purchase cost', { min: 0 }) ?? 0,
  };
}

async function writeAudit(records, context, action, entity, entityId, details) {
  const auditId = crypto.randomUUID();
  await records.put('audit_log', auditId, {
    id: auditId, user_id: context.userId, action, entity,
    entity_id: String(entityId), details, created_at: new Date().toISOString(),
  });
}

async function returnChanges(records, recordType, changes, body) {
  if (!body.returning) return null;
  if (body.single === 'single' && changes.length !== 1) throw queryError(`Expected one ${recordType} record, found ${changes.length}.`);
  if (body.single === 'maybeSingle' && changes.length > 1) throw queryError(`Expected at most one ${recordType} record.`);
  const selection = typeof body.select === 'string' ? body.select : '*';
  const cache = new Map([[recordType, changes]]);
  const projected = await Promise.all(changes.map((row) => projectRow(row, recordType, selection, records, cache)));
  if (body.single === 'single' || body.single === 'maybeSingle') return projected[0] ?? null;
  return projected;
}

export function createTenantBusinessApi(store) {
  return Object.freeze({
    async handleQuery(context, body) {
      const recordType = String(body?.table || '');
      if (!isBusinessRecordType(recordType)) throw Object.assign(new Error(`Unknown tenant record type: ${recordType}`), { status: 400, code: 'unknown_record_type' });
      if (PRIVATE_RECORD_TYPES.has(recordType)) throw Object.assign(new Error('This record type is not available through the tenant business API.'), { status: 403, code: 'private_record_type' });
      const action = body?.action || 'select';
      if (action !== 'select' && !WRITABLE_RECORD_TYPES.has(recordType)) throw queryError(
        'Writes for this pharmacy record type are not enabled until its workflow migration is complete.',
        'tenant_business_write_disabled',
        503,
      );

      return store.transaction(context, async (records) => {
        if (recordType === 'categories' && ['insert', 'update'].includes(action)) {
          const existing = await records.select('categories', { limit: 5000 });
          const changes = [];
          if (action === 'insert') {
            const payloads = Array.isArray(body.payload) ? body.payload : [body.payload];
            if (!payloads.length || payloads.length > 500) throw queryError('A category save must contain 1 to 500 records.');
            const occupiedNames = new Set(existing.map((category) => categoryName(category.name).toLowerCase()));
            for (const payload of payloads) {
              const fields = validateCategoryFields(payload);
              if (!fields.name) throw queryError('A category name is required.');
              const normalizedName = fields.name.toLowerCase();
              if (occupiedNames.has(normalizedName)) throw queryError(`There is already a category called "${fields.name}".`, 'duplicate_category', 409);
              occupiedNames.add(normalizedName);
              const id = payload.id == null ? crypto.randomUUID() : String(payload.id);
              if (existing.some((category) => String(category.id) === id) || changes.some((category) => category.id === id)) {
                throw queryError('A category with this ID already exists.', 'duplicate_record', 409);
              }
              const saved = { ...fields, id, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
              await records.put('categories', id, saved);
              changes.push(saved);
              await writeAudit(records, context, 'create', 'categories', id, { name: saved.name });
            }
          } else {
            const filters = Array.isArray(body.filters) ? body.filters : [];
            if (!filters.length) throw queryError('Choose a category before updating it.');
            const targets = existing.filter((row) => filters.every((filter) => {
              if (filter.op === 'eq') return row[filter.field] === filter.value;
              if (filter.op === 'is' && filter.value === null) return row[filter.field] == null;
              return false;
            }));
            if (targets.length > 500) throw queryError('Update no more than 500 categories at a time.');
            const patch = validateCategoryFields(body.payload);
            const changedNames = new Set(existing
              .filter((category) => !targets.some((target) => target.id === category.id))
              .map((category) => categoryName(category.name).toLowerCase()));
            for (const old of targets) {
              const saved = { ...old, ...patch, id: old.id, updated_at: new Date().toISOString() };
              const normalizedName = categoryName(saved.name).toLowerCase();
              if (changedNames.has(normalizedName)) throw queryError(`There is already a category called "${saved.name}".`, 'duplicate_category', 409);
              changedNames.add(normalizedName);
              await records.put('categories', old.id, saved);
              changes.push(saved);
              await writeAudit(records, context, 'update', 'categories', old.id, { name: saved.name });
            }
          }
          return returnChanges(records, 'categories', changes, body);
        }

        if (recordType === 'products' && ['insert', 'update'].includes(action)) {
          const existing = await records.select('products', { limit: 5000 });
          const categories = await records.select('categories', { limit: 5000 });
          const changes = [];
          if (action === 'insert') {
            const payloads = Array.isArray(body.payload) ? body.payload : [body.payload];
            if (!payloads.length || payloads.length > 500) throw queryError('A product save must contain 1 to 500 records.');
            for (const payload of payloads) {
              const fields = validateProductFields(payload);
              if (!fields.name) throw queryError('Product name is required.');
              if (fields.category_id != null && !categories.some((category) => String(category.id) === fields.category_id)) {
                throw queryError('Choose an existing category.');
              }
              const id = payload.id == null ? crypto.randomUUID() : String(payload.id);
              if (existing.some((product) => String(product.id) === id) || changes.some((product) => product.id === id)) {
                throw queryError('A product with this ID already exists.', 'duplicate_record', 409);
              }
              const saved = buildNewProduct(id, fields);
              await records.put('products', id, saved);
              changes.push(saved);
              await writeAudit(records, context, 'create', 'products', id, { name: saved.name });
            }
          } else {
            const filters = Array.isArray(body.filters) ? body.filters : [];
            if (!filters.length) throw queryError('Choose a product before updating it.');
            const targets = existing.filter((row) => filters.every((filter) => {
              if (filter.op === 'eq') return row[filter.field] === filter.value;
              if (filter.op === 'is' && filter.value === null) return row[filter.field] == null;
              return false;
            }));
            if (targets.length > 500) throw queryError('Update no more than 500 products at a time.');
            const patch = validateProductFields(body.payload);
            if (patch.category_id != null && !categories.some((category) => String(category.id) === patch.category_id)) {
              throw queryError('Choose an existing category.');
            }
            for (const old of targets) {
              const saved = { ...old, ...patch, id: old.id, updated_at: new Date().toISOString() };
              await records.put('products', old.id, saved);
              changes.push(saved);
              await writeAudit(records, context, 'update', 'products', old.id, { name: saved.name });
            }
          }
          return returnChanges(records, 'products', changes, body);
        }

        if (recordType === 'batches' && action === 'insert') {
          const payloads = Array.isArray(body.payload) ? body.payload : [body.payload];
          if (!payloads.length || payloads.length > 500) throw queryError('A stock batch save must contain 1 to 500 records.');
          const products = await records.select('products', { limit: 5000 });
          const existing = await records.select('batches', { limit: 5000 });
          const changes = [];
          for (const payload of payloads) {
            const fields = validateBatchFields(payload);
            const product = products.find((row) => String(row.id) === fields.product_id);
            if (!product) throw queryError('Choose an existing product.');
            if (product.track_expiry !== false && !fields.expiry_date) throw queryError('Enter the expiry date for this stock.');
            const id = payload.id == null ? crypto.randomUUID() : String(payload.id);
            if (existing.some((batch) => String(batch.id) === id) || changes.some((batch) => batch.id === id)) {
              throw queryError('A stock batch with this ID already exists.', 'duplicate_record', 409);
            }
            const now = new Date().toISOString();
            const saved = {
              id, ...fields, status: 'active',
              received_at: fields.received_at || now, created_at: now,
            };
            await records.put('batches', id, saved);
            changes.push(saved);
            await writeAudit(records, context, 'create', 'batches', id, { product_id: saved.product_id, quantity_base: saved.quantity_base });
          }
          return returnChanges(records, 'batches', changes, body);
        }

        if (action !== 'select') throw queryError(
          action === 'delete' ? 'Permanent business-record deletion is disabled; use the archive workflow.' : 'This pharmacy operation is not supported.',
          'tenant_business_write_disabled',
          503,
        );
        const rows = await records.select(recordType, {
          filters: Array.isArray(body?.filters) ? body.filters : [],
          orders: Array.isArray(body?.orders) ? body.orders : [],
          limit: body?.limit,
        });
        if (body?.single === 'single' && rows.length !== 1) {
          throw Object.assign(new Error(`Expected one ${recordType} record, found ${rows.length}.`), { status: 400, code: 'single_record_mismatch' });
        }
        if (body?.single === 'maybeSingle' && rows.length > 1) {
          throw Object.assign(new Error(`Expected at most one ${recordType} record, found ${rows.length}.`), { status: 400, code: 'single_record_mismatch' });
        }
        const cache = new Map([[recordType, rows]]);
        const selection = typeof body?.select === 'string' ? body.select : '*';
        const projected = await Promise.all(rows.map((row) => projectRow(row, recordType, selection, records, cache)));
        if (body?.single === 'maybeSingle') return projected[0] ?? null;
        return projected;
      });
    },
  });
}
