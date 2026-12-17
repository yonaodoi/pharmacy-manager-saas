/*
 * Retail / Wholesale. Each mode is a separate set of data on the main computer (own stock,
 * prices, customers, sales, books and settings); staff sign-ins are shared. The chosen mode
 * is kept per device and sent with every request. Switching happens inside the app (no page
 * reload): the screens reopen on the other data set.
 */
export type Mode = 'retail' | 'wholesale';
const KEY = 'pm-mode';
export const MODE_EVENT = 'pharmacy-mode-changed';
export function getMode(): Mode { try { return localStorage.getItem(KEY) === 'wholesale' ? 'wholesale' : 'retail'; } catch { return 'retail'; } }
export const isWholesaleMode = () => getMode() === 'wholesale';
export function switchMode(mode: Mode) {
  if (mode === getMode()) return;
  try { localStorage.setItem(KEY, mode); } catch { /* ignore */ }
  try { window.dispatchEvent(new CustomEvent(MODE_EVENT, { detail: mode })); } catch { /* ignore */ }
}
export const modeLabel = (m: Mode = getMode()) => (m === 'wholesale' ? 'Wholesale' : 'Retail');

/* The POS reports a sale in progress, so switching can warn before it is cleared. */
let unsavedSale = 0;
export const setUnsavedSale = (n: number) => { unsavedSale = n; };
export const hasUnsavedSale = () => unsavedSale > 0;
