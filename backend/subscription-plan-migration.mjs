import { ALL_ACCESS_PLAN_CODE, TRIAL_PLAN_CODE } from './subscription-plans.mjs';

// Consolidate legacy package codes into the single Complete package using only
// ordinary UPDATE access, so a restricted runtime role can run this at startup.
export async function ensureSubscriptionPlanSchema(pool) {
  const result = await pool.query(
    `UPDATE pharmacy_tenants
     SET plan_code = $1, updated_at = now()
     WHERE plan_code IS DISTINCT FROM $2
       AND plan_code IS DISTINCT FROM $1`,
    [ALL_ACCESS_PLAN_CODE, TRIAL_PLAN_CODE],
  );
  return Number(result.rowCount || 0) > 0;
}
