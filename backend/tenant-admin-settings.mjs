const SETTING_KEYS = [
  'edition', 'wholesale_enabled', 'hide_owner_account', 'hide_glovo_sales_card', 'hide_efris', 'session_timeout_minutes',
  'efris_mode', 'efris_branch_id', 'efris_branch_name', 'efris_device_no', 'efris_device_mac',
  'efris_taxpayer_id', 'efris_user_name', 'efris_legal_name', 'efris_business_name', 'efris_buyer_type',
  'efris_buyer_citizenship', 'efris_buyer_sector', 'efris_invoice_industry_code', 'efris_invoice_kind',
  'efris_walkin_buyer_name', 'efris_payment_cash_code', 'efris_payment_mobile_money_code',
  'efris_payment_bank_code', 'efris_payment_card_code', 'efris_payment_credit_code',
];
const BOOLEAN_SETTING_KEYS = new Set(['wholesale_enabled', 'hide_owner_account', 'hide_glovo_sales_card', 'hide_efris']);
const EDITIONS = ['retail', 'wholesale', 'both'];

const pickSettings = (data = {}) => Object.fromEntries(SETTING_KEYS.map((key) => [key, data[key] ?? null]));

export function cleanTenantSettingsPatch(input = {}) {
  const patch = {};
  for (const [key, value] of Object.entries(input)) {
    if (!SETTING_KEYS.includes(key)) continue;
    if (key === 'edition') {
      if (value === null || value === '') patch[key] = null;
      else if (EDITIONS.includes(value)) patch[key] = value;
      continue;
    }
    if (key === 'session_timeout_minutes') {
      const minutes = Math.floor(Number(value));
      if (Number.isFinite(minutes)) patch[key] = Math.max(1, Math.min(1440, minutes));
      continue;
    }
    if (BOOLEAN_SETTING_KEYS.has(key)) {
      patch[key] = value === true;
      continue;
    }
    const text = String(value ?? '').trim().slice(0, 240);
    patch[key] = text || null;
  }
  return patch;
}

async function withTenant(pool, tenantId, operation) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function readSettingsRow(client) {
  const result = await client.query(
    `SELECT record_id, data
     FROM tenant_business_records
     WHERE record_type = 'settings'
     ORDER BY (record_id = '1') DESC, record_id
     LIMIT 1`,
  );
  return result.rows[0] || null;
}

export async function readTenantAdminSettings(pool, tenantId) {
  return withTenant(pool, tenantId, async (client) => {
    const settings = await readSettingsRow(client);
    const profiles = await client.query(
      `SELECT record_id, data
       FROM tenant_business_records
       WHERE record_type = 'profiles'
       ORDER BY data->>'full_name', record_id`,
    );
    return {
      settings: settings ? { recordId: settings.record_id, ...pickSettings(settings.data) } : null,
      profiles: profiles.rows.map((row) => ({
        id: row.record_id,
        fullName: row.data.full_name || '',
        email: row.data.email || '',
        role: row.data.role || 'dispenser',
        active: row.data.active !== false,
        efrisVisible: row.data.role === 'admin'
          ? row.data.efris_visible === true
          : row.data.dispenser_permissions?.can_submit_efris !== true,
        glovoVisible: row.data.role === 'admin'
          ? row.data.glovo_visible === true
          : row.data.dispenser_permissions?.can_process_glovo_orders !== true,
      })),
    };
  });
}

export async function updateTenantAdminSettings(pool, tenantId, input) {
  const patch = cleanTenantSettingsPatch(input);
  if (!Object.keys(patch).length) return null;
  return withTenant(pool, tenantId, async (client) => {
    const settings = await readSettingsRow(client);
    if (!settings) {
      const data = { id: 1, ...patch };
      await client.query(
        `INSERT INTO tenant_business_records (tenant_id, record_type, record_id, data)
         VALUES (current_setting('app.tenant_id', true)::uuid, 'settings', '1', $1::jsonb)`,
        [JSON.stringify(data)],
      );
      return pickSettings(data);
    }
    const data = { ...settings.data, ...patch, id: 1 };
    await client.query(
      `UPDATE tenant_business_records
       SET data = $2::jsonb, updated_at = now()
       WHERE record_type = 'settings' AND record_id = $1`,
      [settings.record_id, JSON.stringify(data)],
    );
    return pickSettings(data);
  });
}

export async function updateTenantProfileAccess(pool, tenantId, profileId, input = {}) {
  return withTenant(pool, tenantId, async (client) => {
    const result = await client.query(
      `SELECT record_id, data
       FROM tenant_business_records
       WHERE record_type = 'profiles' AND record_id = $1
       LIMIT 1`,
      [String(profileId)],
    );
    const row = result.rows[0];
    if (!row) return null;
    const data = { ...row.data };
    if (Object.prototype.hasOwnProperty.call(input, 'efrisVisible')) {
      const visible = input.efrisVisible === true;
      if (data.role === 'admin') data.efris_visible = visible;
      else data.dispenser_permissions = { ...(data.dispenser_permissions || {}), can_submit_efris: !visible };
    }
    if (Object.prototype.hasOwnProperty.call(input, 'glovoVisible')) {
      const visible = input.glovoVisible === true;
      if (data.role === 'admin') data.glovo_visible = visible;
      else data.dispenser_permissions = { ...(data.dispenser_permissions || {}), can_process_glovo_orders: !visible };
    }
    await client.query(
      `UPDATE tenant_business_records
       SET data = $2::jsonb, updated_at = now()
       WHERE record_type = 'profiles' AND record_id = $1`,
      [row.record_id, JSON.stringify(data)],
    );
    return {
      id: row.record_id,
      fullName: data.full_name || '',
      efrisVisible: data.role === 'admin' ? data.efris_visible === true : data.dispenser_permissions?.can_submit_efris !== true,
      glovoVisible: data.role === 'admin' ? data.glovo_visible === true : data.dispenser_permissions?.can_process_glovo_orders !== true,
    };
  });
}
