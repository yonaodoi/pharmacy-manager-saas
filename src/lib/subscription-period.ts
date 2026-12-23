export type SubscriptionPeriodOption = {
  value: string;
  label: string;
  months?: number;
  days?: number;
};

export const SUBSCRIPTION_PERIOD_OPTIONS: SubscriptionPeriodOption[] = [
  { value: 'weekly', label: 'Weekly (1 week)', days: 7 },
  { value: 'monthly', label: 'Monthly (1 month)', months: 1 },
  { value: 'bimonthly', label: 'Bimonthly (2 months)', months: 2 },
  { value: 'quarterly', label: 'Quarterly (3 months)', months: 3 },
  { value: 'biannually', label: 'Biannually (6 months)', months: 6 },
  { value: 'annually', label: 'Annually (12 months)', months: 12 },
  { value: 'biennially', label: 'Biennially (2 years)', months: 24 },
];

export function subscriptionPeriodLabel(value?: string | null): string {
  if (!value) return '';
  return SUBSCRIPTION_PERIOD_OPTIONS.find((option) => option.value === value)?.label || value.replace(/_/g, ' ');
}

export function dateInputValue(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function addSubscriptionPeriod(from: Date, period: string): Date | null {
  const option = SUBSCRIPTION_PERIOD_OPTIONS.find((item) => item.value === period);
  if (!option) return null;
  const base = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  if (option.days) {
    base.setDate(base.getDate() + option.days);
    return base;
  }
  const months = option.months || 0;
  const target = new Date(base.getFullYear(), base.getMonth() + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(base.getDate(), lastDay));
  return target;
}

// Renewing extends a future expiry date; expired or unset subscriptions start from today.
export function nextExpiryForPeriod(period: string, currentExpiry?: string | null, now = new Date()): string {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let base = today;
  if (currentExpiry) {
    const saved = new Date(currentExpiry);
    if (!Number.isNaN(saved.getTime())) {
      const savedDate = new Date(saved.getFullYear(), saved.getMonth(), saved.getDate());
      if (savedDate.getTime() > today.getTime()) base = savedDate;
    }
  }
  const next = addSubscriptionPeriod(base, period);
  return next ? dateInputValue(next) : '';
}
