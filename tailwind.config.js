/** @type {import('tailwindcss').Config} */
// The app's components use the `blue` and `emerald` utility names for "brand" colour.
// All are mapped to one brand scale held in CSS variables (--brand-50 … --brand-950), so the
// colour theme chosen in Settings → Appearance changes the whole interface at once.
// Defaults (pharmacy green) are in src/index.css; themes are in src/lib/theme.ts.
const brand = Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((n) => [n, `rgb(var(--brand-${n}) / <alpha-value>)`]));
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: { blue: brand, emerald: brand, brand, green: brand },
      fontFamily: { sans: ['Inter', '"Segoe UI"', 'system-ui', '-apple-system', 'sans-serif'] },
      fontSize: { '2xs': ['0.6875rem', { lineHeight: '1rem' }] },
      boxShadow: { card: '0 1px 2px rgba(16,24,40,.04), 0 1px 3px rgba(16,24,40,.06)', pop: '0 12px 32px rgba(16,24,40,.14), 0 2px 6px rgba(16,24,40,.06)' },
    },
  },
  plugins: [],
};
