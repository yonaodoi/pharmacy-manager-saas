export type BusinessDayRow = { business_date?: string | null; created_at?: string | null };

function parts(value: Date, timeZone: string) {
  const formatted = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(value);
  return Object.fromEntries(formatted.map((part) => [part.type, part.value]));
}

export function businessDateKey(value: string | Date, timeZone: string): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('A valid date is required.');
  const local = parts(date, timeZone);
  return `${local.year}-${local.month}-${local.day}`;
}

export function addBusinessDays(day: string, offset: number): string {
  const match = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new Error('A valid business date is required.');
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + offset));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function businessDayStart(day: string, timeZone: string): Date {
  const match = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new Error('A valid business date is required.');
  const target = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  let guess = target;
  for (let i = 0; i < 4; i++) {
    const local = parts(new Date(guess), timeZone);
    const representedAsUtc = Date.UTC(Number(local.year), Number(local.month) - 1, Number(local.day), Number(local.hour), Number(local.minute), Number(local.second));
    const next = target - (representedAsUtc - guess);
    if (next === guess) break;
    guess = next;
  }
  return new Date(guess);
}

export function businessDayStartIso(day: string, timeZone: string): string {
  return businessDayStart(day, timeZone).toISOString();
}

export function businessDayEndIso(day: string, timeZone: string): string {
  return new Date(businessDayStart(addBusinessDays(day, 1), timeZone).getTime() - 1).toISOString();
}

export function millisecondsUntilBusinessMidnight(now: Date, timeZone: string): number {
  const tomorrow = addBusinessDays(businessDateKey(now, timeZone), 1);
  return Math.max(0, businessDayStart(tomorrow, timeZone).getTime() - now.getTime());
}

export function filterBusinessDateRows<T extends BusinessDayRow>(rows: T[], day: string, timeZone: string): T[] {
  return rows.filter((row) => {
    if (row.business_date) return row.business_date === day;
    return !!row.created_at && businessDateKey(row.created_at, timeZone) === day;
  });
}

export function formatBusinessDay(day: string, timeZone: string, options: Intl.DateTimeFormatOptions = {}): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, ...options }).format(businessDayStart(day, timeZone));
}
