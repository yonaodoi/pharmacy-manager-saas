export const TRIAL_PLAN_CODE = 'trial';
export const ALL_ACCESS_PLAN_CODE = 'complete';

// Only Trial and the single all-feature Complete package remain. Legacy package
// codes (basic, standard, premium, enterprise, etc.) are treated as Complete.
export function normalizeSubscriptionPlan(value) {
  return String(value || '').trim().toLowerCase() === TRIAL_PLAN_CODE
    ? TRIAL_PLAN_CODE
    : ALL_ACCESS_PLAN_CODE;
}
