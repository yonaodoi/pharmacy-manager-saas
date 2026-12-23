import {
  formatPharmacyId,
  pharmacyNumberFromId,
  pharmacyPrefixFromName,
  PHARMACY_ID_NUMBER_LOCK,
} from './pharmacy-ids.mjs';

async function pendingPharmacyIdCount(pool) {
  const result = await pool.query(
    `SELECT count(*)::int AS pending_count
     FROM pharmacy_tenants
     WHERE pharmacy_id IS NULL OR pharmacy_id !~ '^[A-Z]{3}-[0-9]{4,}$'`,
  );
  return Number(result.rows[0]?.pending_count || 0);
}

// Existing tenants keep their IDs; legacy PH-... tenants are assigned the next
// global short-ID numbers in creation order. Only ordinary SELECT/UPDATE access
// to pharmacy_tenants is needed, so a restricted runtime role can run this.
export async function ensurePharmacyIdSchema(pool) {
  if (await pendingPharmacyIdCount(pool) === 0) return false;

  const client = await pool.connect();
  let migrated = 0;
  try {
    await client.query('BEGIN');
    // Serialize with concurrent registrations and other instances running this migration.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)', [PHARMACY_ID_NUMBER_LOCK]);
    const result = await client.query(
      `SELECT id, name, pharmacy_id
       FROM pharmacy_tenants
       ORDER BY created_at ASC, id ASC
       FOR UPDATE`,
    );
    let nextNumber = 0;
    const needsId = [];
    for (const row of result.rows) {
      const number = pharmacyNumberFromId(row.pharmacy_id);
      if (number > nextNumber) nextNumber = number;
      else if (!number) needsId.push(row);
    }
    for (const row of needsId) {
      nextNumber += 1;
      const pharmacyId = formatPharmacyId(pharmacyPrefixFromName(row.name), nextNumber);
      await client.query('UPDATE pharmacy_tenants SET pharmacy_id = $1 WHERE id = $2', [pharmacyId, row.id]);
      migrated += 1;
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  if (await pendingPharmacyIdCount(pool) > 0) {
    throw new Error('Some pharmacy tenants still do not have a short pharmacy ID after migration.');
  }
  return migrated > 0;
}
