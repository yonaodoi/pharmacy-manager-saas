/*
 * Colour themes. The interface's brand colour, sidebar and page background come from CSS
 * variables (see tailwind.config.js and index.css), so a theme is applied instantly by
 * changing those variables. Each device can pick its own theme; an administrator can also
 * set the pharmacy's theme for every device (settings.theme).
 */
type Scale = [string, string, string, string, string, string, string, string, string, string, string];
export interface ThemeDef { id: string; name: string; brand: Scale; sidebar: string; bg: string; accent: string }
const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;

export const THEMES: ThemeDef[] = [
  { id: 'green', name: 'Pharmacy green', brand: ['#f1f8ec', '#e0f0d4', '#c2e1ab', '#9bcd79', '#77b64d', '#5c9b33', '#477f27', '#3a6522', '#30511f', '#29441c', '#14250c'], sidebar: '#15291b', bg: '#f5f7f4', accent: '#8ccd5f' },
  { id: 'blue', name: 'Ocean blue', brand: ['#eff6ff', '#dbeafe', '#bfdbfe', '#93c5fd', '#60a5fa', '#3b82f6', '#2563eb', '#1d4ed8', '#1e40af', '#1e3a8a', '#172554'], sidebar: '#0f1d3a', bg: '#f4f6fa', accent: '#93c5fd' },
  { id: 'teal', name: 'Teal', brand: ['#f0fdfa', '#ccfbf1', '#99f6e4', '#5eead4', '#2dd4bf', '#14b8a6', '#0d9488', '#0f766e', '#115e59', '#134e4a', '#042f2e'], sidebar: '#0b2a28', bg: '#f3f7f6', accent: '#5eead4' },
  { id: 'purple', name: 'Royal purple', brand: ['#f5f3ff', '#ede9fe', '#ddd6fe', '#c4b5fd', '#a78bfa', '#8b5cf6', '#7c3aed', '#6d28d9', '#5b21b6', '#4c1d95', '#2e1065'], sidebar: '#1d1236', bg: '#f6f5fa', accent: '#c4b5fd' },
  { id: 'maroon', name: 'Maroon', brand: ['#fdf2f4', '#fce7eb', '#f9d0d9', '#f4a9b9', '#ec7593', '#df4a71', '#c42c58', '#a42049', '#891d41', '#751c3c', '#41091d'], sidebar: '#2b0e18', bg: '#faf5f6', accent: '#f4a9b9' },
  { id: 'orange', name: 'Sunset orange', brand: ['#fff7ed', '#ffedd5', '#fed7aa', '#fdba74', '#fb923c', '#f97316', '#d9590b', '#b8450c', '#933712', '#772f12', '#431407'], sidebar: '#2a170c', bg: '#faf6f2', accent: '#fdba74' },
  { id: 'gold', name: 'Gold', brand: ['#fefbe8', '#fef7c3', '#feec8a', '#fdda47', '#f9c416', '#e9ab09', '#b98205', '#935d08', '#7a4a0f', '#673d13', '#3c1f06'], sidebar: '#271c08', bg: '#faf8f1', accent: '#fdda47' },
  { id: 'slate', name: 'Charcoal', brand: ['#f8fafc', '#f1f5f9', '#e2e8f0', '#cbd5e1', '#94a3b8', '#64748b', '#475569', '#334155', '#1e293b', '#0f172a', '#020617'], sidebar: '#111827', bg: '#f4f5f7', accent: '#cbd5e1' },
  { id: 'indigo', name: 'Indigo', brand: ['#eef2ff', '#e0e7ff', '#c7d2fe', '#a5b4fc', '#818cf8', '#6366f1', '#4f46e5', '#4338ca', '#3730a3', '#312e81', '#1e1b4b'], sidebar: '#1e1b3d', bg: '#f5f5fb', accent: '#a5b4fc' },
  { id: 'rose', name: 'Rose', brand: ['#fff1f2', '#ffe4e6', '#fecdd3', '#fda4af', '#fb7185', '#f43f5e', '#e11d48', '#be123c', '#9f1239', '#881337', '#4c0519'], sidebar: '#32121f', bg: '#fbf5f7', accent: '#fda4af' },
  { id: 'cyan', name: 'Cyan', brand: ['#ecfeff', '#cffafe', '#a5f3fc', '#67e8f9', '#22d3ee', '#06b6d4', '#0891b2', '#0e7490', '#155e75', '#164e63', '#083344'], sidebar: '#0b2932', bg: '#f2f8f9', accent: '#67e8f9' },
  { id: 'mint', name: 'Mint', brand: ['#ecfdf5', '#d1fae5', '#a7f3d0', '#6ee7b7', '#34d399', '#10b981', '#059669', '#047857', '#065f46', '#064e3b', '#022c22'], sidebar: '#102d24', bg: '#f3f8f5', accent: '#6ee7b7' },
  { id: 'copper', name: 'Copper', brand: ['#fff7ed', '#ffedd5', '#fed7aa', '#fdba74', '#fb923c', '#f97316', '#c2410c', '#9a3412', '#7c2d12', '#65240f', '#431407'], sidebar: '#2c1b15', bg: '#faf6f2', accent: '#fdba74' },
  { id: 'sky', name: 'Sky', brand: ['#f0f9ff', '#e0f2fe', '#bae6fd', '#7dd3fc', '#38bdf8', '#0ea5e9', '#0284c7', '#0369a1', '#075985', '#0c4a6e', '#082f49'], sidebar: '#10283b', bg: '#f3f8fb', accent: '#7dd3fc' },
];
export const DEFAULT_THEME = 'green';

const toRgb = (hex: string): [number, number, number] => { const h = hex.replace('#', ''); const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const toHex = (r: number[]) => `#${r.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
const mix = (hex: string, with_: string, amount: number) => { const a = toRgb(hex); const b = toRgb(with_); return toHex(a.map((v, i) => v + (b[i] - v) * amount)); };

/** A full theme from one colour (used as the main button colour). */
export function themeFromColour(hex: string): ThemeDef {
  const w = '#ffffff'; const k = '#000000';
  const brand: Scale = [mix(hex, w, 0.94), mix(hex, w, 0.87), mix(hex, w, 0.72), mix(hex, w, 0.52), mix(hex, w, 0.3), mix(hex, w, 0.12), hex, mix(hex, k, 0.17), mix(hex, k, 0.32), mix(hex, k, 0.45), mix(hex, k, 0.66)];
  return { id: `custom:${hex}`, name: 'Custom colour', brand, sidebar: mix(hex, '#0b0f0d', 0.8), bg: mix(hex, '#f6f7f6', 0.95), accent: brand[3] };
}
export function resolveTheme(id: string | null | undefined): ThemeDef {
  if (id && /^custom:#[0-9a-f]{6}$/i.test(id)) return themeFromColour(id.slice(7));
  return THEMES.find((t) => t.id === id) || THEMES[0];
}

const LOCAL_KEY = 'pm-theme';
export function deviceTheme(): string | null { try { return localStorage.getItem(LOCAL_KEY); } catch { return null; } }
export function setDeviceTheme(id: string | null) { try { if (id) localStorage.setItem(LOCAL_KEY, id); else localStorage.removeItem(LOCAL_KEY); } catch { /* storage blocked */ } }

let applied: ThemeDef = THEMES[0];
export function applyTheme(id: string | null | undefined) {
  const t = resolveTheme(id);
  applied = t;
  const root = document.documentElement.style;
  t.brand.forEach((hex, i) => root.setProperty(`--brand-${STEPS[i]}`, toRgb(hex).join(' ')));
  root.setProperty('--pm-sidebar', t.sidebar);
  root.setProperty('--pm-bg', t.bg);
  root.setProperty('--pm-accent', toRgb(t.accent).join(' '));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.sidebar);
}
/** The theme's dark brand colour as RGB, for PDF and Word reports. */
export function reportColour(): [number, number, number] { return toRgb(applied.brand[7]); }
export function reportColourHex(): string { return applied.brand[7]; }
export function reportTint(): { light: string; mid: string } { return { light: applied.brand[0], mid: applied.brand[1] }; }
export function reportTintRgb(): { light: [number, number, number]; mid: [number, number, number] } { return { light: toRgb(applied.brand[0]), mid: toRgb(applied.brand[1]) }; }
