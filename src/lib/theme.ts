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
  { id: 'sky', name: 'Sky', brand: ['#f0f9ff', '#e0f2fe', '#bae6fd', '#7dd3fc', '#38bdf8', '#0ea5e9', '#0284c7', '#0369a1', '#075985', '#0c4a6e', '#082f49'], sidebar: '#10283b', bg: '#f3f8fb', accent: '#7dd3fc' },,
  { id: 'emerald', name: 'Emerald', brand: ['#ecfdf5','#d1fae5','#a7f3d0','#6ee7b7','#34d399','#10b981','#059669','#047857','#065f46','#064e3b','#022c22'], sidebar: '#0f2f24', bg: '#f3f8f5', accent: '#6ee7b7' },
  { id: 'lime', name: 'Lime', brand: ['#f7fee7','#ecfccb','#d9f99d','#bef264','#a3e635','#84cc16','#65a30d','#4d7c0f','#3f6212','#365314','#1a2e05'], sidebar: '#1e2b0b', bg: '#f7faf1', accent: '#bef264' },
  { id: 'olive', name: 'Olive', brand: ['#f6f7f1','#e8ead9','#d2d6b5','#b4bc86','#979f5e','#7d8546','#626938','#4e542f','#404529','#363a24','#1c1f10'], sidebar: '#232714', bg: '#f7f8f3', accent: '#b4bc86' },
  { id: 'forest', name: 'Forest', brand: ['#f2f8f3','#deeee1','#bfdcc7','#93c3a2','#649f79','#478560','#376a4d','#2d5540','#264536','#203a2e','#102119'], sidebar: '#13281d', bg: '#f4f8f5', accent: '#93c3a2' },
  { id: 'navy', name: 'Navy', brand: ['#eff6ff','#dbeafe','#bfdbfe','#93b4fd','#6090fa','#3b6ff6','#2855eb','#2042d8','#1e3aaf','#1e338a','#172554'], sidebar: '#0d1833', bg: '#f4f6fa', accent: '#93b4fd' },
  { id: 'steel', name: 'Steel blue', brand: ['#f3f7fb','#e6eef7','#cedded','#a9c3da','#7ea3c2','#5f86ad','#4b6d93','#3f5978','#374b63','#314054','#1d2836'], sidebar: '#182230', bg: '#f5f7fa', accent: '#a9c3da' },
  { id: 'cobalt', name: 'Cobalt', brand: ['#eef4ff','#dbe8ff','#bfd5ff','#94b8ff','#6392ff','#3f6fff','#2f55f5','#2644d8','#2340ae','#223b89','#16204f'], sidebar: '#121a3a', bg: '#f4f6fb', accent: '#94b8ff' },
  { id: 'aqua', name: 'Aqua', brand: ['#effefd','#ccfbf8','#99f6ef','#5eeae3','#2dd4d0','#14b8b8','#0d9494','#0f7676','#115f5f','#134f4f','#042f2f'], sidebar: '#0a2a2a', bg: '#f2f9f9', accent: '#5eeae3' },
  { id: 'turquoise', name: 'Turquoise', brand: ['#effcfb','#d6f6f4','#b0ece8','#7ddbd8','#4ac2c2','#2ea7a9','#247f85','#23686d','#22555a','#21484c','#0f2e33'], sidebar: '#112a2d', bg: '#f3f9f9', accent: '#7ddbd8' },
  { id: 'lavender', name: 'Lavender', brand: ['#f8f5ff','#efe9fe','#e2d8fd','#ccb8fa','#b08ef5','#9568eb','#7f4bda','#6a3abd','#58319a','#492a7d','#2d1652'], sidebar: '#21133a', bg: '#f8f6fb', accent: '#ccb8fa' },
  { id: 'violet', name: 'Violet', brand: ['#f7f3ff','#efe8ff','#dfd0ff','#c7aaff','#a97aff','#8e4ff5','#7a35dd','#6829be','#56239a','#47207d','#2b0f52'], sidebar: '#201136', bg: '#f7f5fb', accent: '#c7aaff' },
  { id: 'plum', name: 'Plum', brand: ['#fdf4ff','#fae8ff','#f5d0fe','#f0abfc','#e879f9','#d946ef','#c026d3','#a21caf','#86198f','#701a75','#4a044e'], sidebar: '#2d1030', bg: '#faf5fa', accent: '#f0abfc' },
  { id: 'magenta', name: 'Magenta', brand: ['#fdf2f8','#fce7f3','#fbcfe8','#f9a8d4','#f472b6','#ec4899','#db2777','#be185d','#9d174d','#831843','#500724'], sidebar: '#321023', bg: '#fbf5f8', accent: '#f9a8d4' },
  { id: 'pink', name: 'Pink', brand: ['#fdf2f7','#fce7ef','#fbcfe0','#f9a8c8','#f472a8','#ec4890','#db2770','#be185a','#9d174a','#831740','#500720'], sidebar: '#311020', bg: '#fbf5f7', accent: '#f9a8c8' },
  { id: 'crimson', name: 'Crimson', brand: ['#fff1f2','#ffe4e6','#fecdd3','#fda4af','#fb7185','#ef4444','#dc2626','#b91c1c','#991b1b','#7f1d1d','#450a0a'], sidebar: '#2f1214', bg: '#fbf5f5', accent: '#fda4af' },
  { id: 'red', name: 'Red', brand: ['#fef2f2','#fee2e2','#fecaca','#fca5a5','#f87171','#ef4444','#dc2626','#b91c1c','#991b1b','#7f1d1d','#450a0a'], sidebar: '#2d1111', bg: '#fbf5f5', accent: '#fca5a5' },
  { id: 'brick', name: 'Brick', brand: ['#fdf4f3','#fbe8e6','#f6d2ce','#eeafa8','#e28176','#d05a52','#b8433e','#9a3633','#80302f','#6b2b2b','#3a1213'], sidebar: '#2a1515', bg: '#faf6f5', accent: '#eeafa8' },
  { id: 'terracotta', name: 'Terracotta', brand: ['#fdf6f3','#fbeae3','#f6d3c5','#efb49a','#e58c66','#d66b43','#c25335','#a1422d','#84392a','#6d3228','#3b1711'], sidebar: '#2b1812', bg: '#faf6f4', accent: '#efb49a' },
  { id: 'amber', name: 'Amber', brand: ['#fffbeb','#fef3c7','#fde68a','#fcd34d','#fbbf24','#f59e0b','#d97706','#b45309','#92400e','#78350f','#451a03'], sidebar: '#2a1d08', bg: '#fbf8f1', accent: '#fcd34d' },
  { id: 'yellow', name: 'Yellow', brand: ['#fefce8','#fef9c3','#fef08a','#fde047','#facc15','#eab308','#ca8a04','#a16207','#854d0e','#713f12','#422006'], sidebar: '#292108', bg: '#fbfaf1', accent: '#fde047' },
  { id: 'sand', name: 'Sand', brand: ['#faf8f3','#f2eee3','#e4dcc7','#d1c3a0','#bcaa79','#a8925d','#8f784b','#766141','#61513a','#524533','#2d251a'], sidebar: '#262216', bg: '#faf8f4', accent: '#d1c3a0' },
  { id: 'coffee', name: 'Coffee', brand: ['#f8f5f2','#eee7df','#dbcdbd','#c3aa92','#ac886c','#9a7257','#835d48','#6d4b3f','#5a3f37','#4b3631','#2a1d1a'], sidebar: '#261a17', bg: '#f9f6f4', accent: '#c3aa92' },
  { id: 'brown', name: 'Brown', brand: ['#f8f6f4','#efebe7','#ddd3ca','#c5b3a3','#a98f7a','#937761','#7d6150','#684f44','#57423a','#493834','#281d1b'], sidebar: '#251a18', bg: '#f8f6f4', accent: '#c5b3a3' },
  { id: 'chocolate', name: 'Chocolate', brand: ['#faf6f2','#f2e9df','#e3d0be','#d0ad91','#bc8966','#a96f4d','#8f5740','#764639','#623c33','#52342e','#2d1916'], sidebar: '#291916', bg: '#faf7f4', accent: '#d0ad91' },
  { id: 'taupe', name: 'Taupe', brand: ['#f8f7f6','#efedeb','#dddad6','#c3beb7','#a59d93','#8d8378','#756c63','#615a53','#514c47','#45413d','#272422'], sidebar: '#22201f', bg: '#f8f7f6', accent: '#c3beb7' },
  { id: 'graphite', name: 'Graphite', brand: ['#f7f7f7','#e8e8e8','#d1d1d1','#b0b0b0','#888888','#6d6d6d','#5d5d5d','#4f4f4f','#454545','#3d3d3d','#262626'], sidebar: '#1a1a1a', bg: '#f7f7f7', accent: '#b0b0b0' },
  { id: 'pewter', name: 'Pewter', brand: ['#f6f7f8','#eaedef','#d4d9dd','#b2bcc4','#8a98a4','#6d7c8a','#596674','#4a5560','#404851','#393f46','#24282d'], sidebar: '#1b1f24', bg: '#f6f7f8', accent: '#b2bcc4' },
  { id: 'midnight', name: 'Midnight', brand: ['#f3f6fb','#e5ebf6','#cedaed','#a9c1de','#7da1cb','#5d83ba','#496a9f','#3e5782','#36496b','#30405a','#202a3c'], sidebar: '#141b28', bg: '#f4f6fa', accent: '#a9c1de' },
  { id: 'ocean-deep', name: 'Deep ocean', brand: ['#f1f8fa','#dceff3','#bddfe8','#8ec7d6','#589db5','#3d8199','#346a81','#2f586a','#2c4a59','#28404d','#162a34'], sidebar: '#13232c', bg: '#f3f8f9', accent: '#8ec7d6' },
  { id: 'seafoam', name: 'Seafoam', brand: ['#f2fbf8','#ddf5ec','#bc ebda','#8fd9c1','#5fc0a2','#3fa688','#33866f','#2b6c5b','#26604f','#224b40','#113029'], sidebar: '#122a23', bg: '#f3f9f7', accent: '#8fd9c1' },
  { id: 'moss', name: 'Moss', brand: ['#f5f8f2','#e7efe0','#cedfc2','#acc792','#8aad70','#6d9253','#556f41','#445a37','#394a30','#323f2c','#192315'], sidebar: '#1c2717', bg: '#f6f8f4', accent: '#acc792' },
  { id: 'sage', name: 'Sage', brand: ['#f6f7f6','#e9ece9','#d3d9d3','#b2bdb2','#8b9b8b','#6f8170','#59685a','#49554a','#3d463e','#343b35','#1c211d'], sidebar: '#1d241e', bg: '#f6f7f6', accent: '#b2bdb2' },
  { id: 'blush', name: 'Blush', brand: ['#fcf5f5','#f8e8e8','#f2d4d4','#e8b8b8','#da9393','#c86d6d','#b25252','#944242','#7b3a3a','#683434','#381818'], sidebar: '#2b1717', bg: '#fbf6f6', accent: '#e8b8b8' },
  { id: 'coral', name: 'Coral', brand: ['#fff5f3','#ffe8e4','#ffd5cd','#ffb5a6','#ff8a72','#f96a4d','#e64e32','#c13d25','#9f3523','#843223','#47150d'], sidebar: '#2f1813', bg: '#fff7f5', accent: '#ffb5a6' },
  { id: 'peach', name: 'Peach', brand: ['#fff7f2','#ffede2','#ffd8c2','#ffba94','#ff935d','#f9733b','#ea5820','#c24416','#9a3918','#7d321a','#441709'], sidebar: '#2d1a11', bg: '#fff8f4', accent: '#ffba94' },
  { id: 'sunflower', name: 'Sunflower', brand: ['#fffce8','#fff8c2','#fff088','#ffe245','#ffd31a','#f0b800','#c98e00','#9f6900','#835206','#6c430c','#3f2204'], sidebar: '#2a1f07', bg: '#fffdf2', accent: '#ffe245' },
  { id: 'royal-blue', name: 'Royal blue', brand: ['#eff4ff','#dce8ff','#c0d6ff','#94baff','#6293ff','#3c6bff','#2450f5','#1a3ee1','#1b35b5','#1d338f','#161f54'], sidebar: '#12183a', bg: '#f4f6fb', accent: '#94baff' },
  { id: 'periwinkle', name: 'Periwinkle', brand: ['#f3f4ff','#e8e9ff','#d5d7ff','#b8bbff','#9496ff','#7572ff','#634ff7','#553de0','#4733b5','#3d2f91','#251b55'], sidebar: '#1c1738', bg: '#f6f6fb', accent: '#b8bbff' },
  { id: 'orchid', name: 'Orchid', brand: ['#fbf5ff','#f5e8ff','#ecd4ff','#deb3ff','#c983ff','#b255f7','#9a38db','#802db5','#6a2892','#582376','#39104f'], sidebar: '#261133', bg: '#faf6fc', accent: '#deb3ff' },
  { id: 'berry', name: 'Berry', brand: ['#fdf2f8','#fbe8f2','#f8d3e6','#f2b0d2','#e882b5','#d95795','#c23a76','#a62c5f','#8a2851','#742646','#451226'], sidebar: '#2d1221', bg: '#fcf5f8', accent: '#f2b0d2' },
  { id: 'wine', name: 'Wine', brand: ['#fcf3f5','#f8e6ea','#f2d0d8','#e8aebd','#d9849a','#c45d79','#aa4360','#8f3550','#783046','#672c3f','#3a141f'], sidebar: '#2a111a', bg: '#fbf5f7', accent: '#e8aebd' }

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
