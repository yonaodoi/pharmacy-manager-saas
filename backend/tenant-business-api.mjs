import crypto from 'node:crypto';
import { isBusinessRecordType } from './business-record-types.mjs';

const PRIVATE_RECORD_TYPES = new Set(['local_users', 'till_devices']);
const CATEGORY_FIELDS = new Set(['name', 'medicine_class']);
const MEDICINE_CLASSES = new Set(['otc', 'pom', 'mixed']);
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

export function createTenantBusinessApi(store) {
  return Object.freeze({
    async handleQuery(context, body) {
      const recordType = String(body?.table || '');
      if (!isBusinessRecordType(recordType)) throw Object.assign(new Error(`Unknown tenant record type: ${recordType}`), { status: 400, code: 'unknown_record_type' });
      if (PRIVATE_RECORD_TYPES.has(recordType)) throw Object.assign(new Error('This record type is not available through the tenant business API.'), { status: 403, code: 'private_record_type' });
      const action = body?.action || 'select';
      if (action !== 'select' && recordType !== 'categories') throw queryError(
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
              const auditId = crypto.randomUUID();
              await records.put('audit_log', auditId, {
                id: auditId, user_id: context.userId, action: 'create', entity: 'categories',
                entity_id: id, details: { name: saved.name }, created_at: new Date().toISOString(),
              });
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
              const auditId = crypto.randomUUID();
              await records.put('audit_log', auditId, {
                id: auditId, user_id: context.userId, action: 'update', entity: 'categories',
                entity_id: String(old.id), details: { name: saved.name }, created_at: new Date().toISOString(),
              });
            }
          }
          if (!body.returning) return null;
          if (body.single === 'single' && changes.length !== 1) throw queryError(`Expected one category record, found ${changes.length}.`);
          if (body.single === 'maybeSingle' && changes.length > 1) throw queryError('Expected at most one category record.');
          const selection = typeof body.select === 'string' ? body.select : '*';
          const cache = new Map([['categories', changes]]);
          const projected = await Promise.all(changes.map((row) => projectRow(row, 'categories', selection, records, cache)));
          if (body.single === 'single' || body.single === 'maybeSingle') return projected[0] ?? null;
          return projected;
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
          throw Object.assign(new Error(`Expected at most one ${recordType} record.`), { status: 400, code: 'single_record_mismatch' });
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
