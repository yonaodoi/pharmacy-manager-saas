export const FONT_SIZE_MIN = 10;
export const FONT_SIZE_MAX = 20;
export const DEFAULT_FONT_SIZE = 14;
export const FONT_SIZES = [10,11,12,13,14,15,16,17,18,19,20] as const;

export const FONT_FAMILIES = [
  { label: "Inter (default)", value: "Inter, \"Segoe UI\", system-ui, sans-serif" },
  { label: "DM Sans", value: "\"DM Sans\", Inter, system-ui, sans-serif" },
  { label: "Roboto", value: "Roboto, \"Segoe UI\", sans-serif" },
  { label: "Open Sans", value: "\"Open Sans\", Arial, sans-serif" },
  { label: "Lato", value: "Lato, Arial, sans-serif" },
  { label: "Montserrat", value: "Montserrat, Arial, sans-serif" },
  { label: "Poppins", value: "Poppins, Arial, sans-serif" },
  { label: "Nunito", value: "Nunito, Arial, sans-serif" },
  { label: "Nunito Sans", value: "\"Nunito Sans\", Arial, sans-serif" },
  { label: "Raleway", value: "Raleway, Arial, sans-serif" },
  { label: "Ubuntu", value: "Ubuntu, Arial, sans-serif" },
  { label: "Merriweather Sans", value: "\"Merriweather Sans\", Arial, sans-serif" },
  { label: "Source Sans 3", value: "\"Source Sans 3\", Arial, sans-serif" },
  { label: "Noto Sans", value: "\"Noto Sans\", Arial, sans-serif" },
  { label: "Work Sans", value: "\"Work Sans\", Arial, sans-serif" },
  { label: "Rubik", value: "Rubik, Arial, sans-serif" },
  { label: "Karla", value: "Karla, Arial, sans-serif" },
  { label: "Cabin", value: "Cabin, Arial, sans-serif" },
  { label: "Quicksand", value: "Quicksand, Arial, sans-serif" },
  { label: "Mulish", value: "Mulish, Arial, sans-serif" },
  { label: "Barlow", value: "Barlow, Arial, sans-serif" },
  { label: "Manrope", value: "Manrope, Arial, sans-serif" },
  { label: "Outfit", value: "Outfit, Arial, sans-serif" },
  { label: "Plus Jakarta Sans", value: "\"Plus Jakarta Sans\", Arial, sans-serif" },
  { label: "Figtree", value: "Figtree, Arial, sans-serif" },
  { label: "IBM Plex Sans", value: "\"IBM Plex Sans\", Arial, sans-serif" },
  { label: "PT Sans", value: "\"PT Sans\", Arial, sans-serif" },
  { label: "Segoe UI", value: "\"Segoe UI\", system-ui, sans-serif" },
  { label: "Arial", value: "Arial, Helvetica, sans-serif" },
  { label: "Verdana", value: "Verdana, Geneva, sans-serif" },
  { label: "Tahoma", value: "Tahoma, Geneva, sans-serif" },
  { label: "Trebuchet MS", value: "\"Trebuchet MS\", Arial, sans-serif" },
  { label: "Calibri", value: "Calibri, \"Trebuchet MS\", sans-serif" },
  { label: "Candara", value: "Candara, \"Trebuchet MS\", sans-serif" },
  { label: "Century Gothic", value: "\"Century Gothic\", Arial, sans-serif" },
  { label: "Gill Sans", value: "\"Gill Sans\", \"Trebuchet MS\", sans-serif" },
  { label: "Lucida Sans", value: "\"Lucida Sans Unicode\", \"Lucida Grande\", sans-serif" },
  { label: "Franklin Gothic", value: "\"Franklin Gothic Medium\", Arial, sans-serif" },
  { label: "Georgia (serif)", value: "Georgia, \"Times New Roman\", serif" },
  { label: "Times New Roman (serif)", value: "\"Times New Roman\", Times, serif" },
  { label: "Cambria (serif)", value: "Cambria, Georgia, serif" },
  { label: "Palatino (serif)", value: "\"Palatino Linotype\", Palatino, serif" },
  { label: "Book Antiqua (serif)", value: "\"Book Antiqua\", Palatino, serif" },
  { label: "Garamond (serif)", value: "Garamond, \"Times New Roman\", serif" },
  { label: "Merriweather (serif)", value: "Merriweather, Georgia, serif" },
  { label: "Playfair Display (serif)", value: "\"Playfair Display\", Georgia, serif" },
  { label: "Lora (serif)", value: "Lora, Georgia, serif" },
  { label: "Consolas (mono)", value: "Consolas, \"Courier New\", monospace" },
  { label: "Courier New (mono)", value: "\"Courier New\", Courier, monospace" },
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
