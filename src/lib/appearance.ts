export const FONT_SIZE_MIN = 10;
export const FONT_SIZE_MAX = 18;
export const DEFAULT_FONT_SIZE = 14;

export const FONT_FAMILIES = [
  { label: 'Inter (default)', value: 'Inter, "Segoe UI", system-ui, sans-serif' },
  { label: 'Segoe UI', value: '"Segoe UI", system-ui, sans-serif' },
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'Verdana (wide, easy to read)', value: 'Verdana, Geneva, sans-serif' },
  { label: 'Tahoma', value: 'Tahoma, Geneva, sans-serif' },
  { label: 'Trebuchet MS', value: '"Trebuchet MS", Arial, sans-serif' },
  { label: 'Roboto', value: 'Roboto, "Segoe UI", sans-serif' },
  { label: 'Open Sans', value: '"Open Sans", Arial, sans-serif' },
  { label: 'Georgia (serif)', value: 'Georgia, "Times New Roman", serif' },
  { label: 'Lucida Sans', value: '"Lucida Sans Unicode", "Lucida Grande", sans-serif' },
] as const;

export type FontFamily = (typeof FONT_FAMILIES)[number]['value'];

export function normalizeFontFamily(value: string | null | undefined): FontFamily {
  return FONT_FAMILIES.find((font) => font.value === value)?.value || FONT_FAMILIES[0].value;
}

export function normalizeFontSize(value: unknown): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed)) return DEFAULT_FONT_SIZE;
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(parsed)));
}
