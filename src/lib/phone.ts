/*
 * Phone number tidying (same rules as scripts/phone.mjs on the server).
 * Ugandan numbers become "+256 778 453 970": 0778453970, 778453970, 256778453970 and
 * +256778453970 all give the same result. Several numbers separated by / , ; become
 * "+256 778 453 970 / +256 757 138 745". Other countries are kept as typed.
 */
const NINE_DIGIT_CODES = ['256', '254', '255', '250', '257', '211', '243'];
function formatOne(raw: string): string {
  const t = raw.trim().replace(/\s+/g, ' ');
  if (!t) return '';
  let d = t.replace(/[^\d+]/g, '');
  if (d.startsWith('00')) d = `+${d.slice(2)}`;
  const digits = d.replace(/\D/g, '');
  const plus = d.startsWith('+');
  let cc: string | null = null; let nsn: string | null = null;
  const code = NINE_DIGIT_CODES.find((c) => digits.startsWith(c) && digits.length === 12);
  if (code) { cc = code; nsn = digits.slice(3); }
  else if (!plus && digits.length === 10 && digits.startsWith('0')) { cc = '256'; nsn = digits.slice(1); }
  else if (!plus && digits.length === 9 && /^[2-7]/.test(digits)) { cc = '256'; nsn = digits; }
  if (cc && nsn && nsn.length === 9) return `+${cc} ${nsn.slice(0, 3)} ${nsn.slice(3, 6)} ${nsn.slice(6)}`;
  return t;
}
export function formatPhone(value: string | null | undefined): string {
  if (!value) return '';
  return String(value).split(/\s*(?:[/,;]|\bor\b)\s*/i).map((p) => p.trim()).filter(Boolean).map(formatOne).join(' / ');
}
/** Extra search text so "0778453970" or "778 453" finds "+256 778 453 970". */
export function phoneSearchText(value: string | null | undefined): string {
  if (!value) return '';
  return String(value).split('/').map((p) => { const d = p.replace(/\D/g, ''); return d.startsWith('256') ? `${d} 0${d.slice(3)} ${d.slice(3)}` : d; }).join(' ');
}
