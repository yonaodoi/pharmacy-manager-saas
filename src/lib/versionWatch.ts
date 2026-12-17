/*
 * Keeps every open window on the version the main computer runs. The page carries its
 * version (<meta name="pm-version">, added by the server). When the server reports a
 * different one (an update was installed from any device), the window reloads itself -
 * unless a sale is being made, then it asks first.
 */
import { hasUnsavedSale } from '@/lib/mode';

export const VERSION_EVENT = 'pharmacy-new-version';
const pageVersion = () => document.querySelector('meta[name="pm-version"]')?.getAttribute('content') || '';
let pending: string | null = null;
export const pendingVersion = () => pending;

export async function reloadToNewVersion() {
  try { if ('caches' in window) for (const k of await caches.keys()) await caches.delete(k); } catch { /* ignore */ }
  try { const regs = await navigator.serviceWorker?.getRegistrations(); for (const r of regs || []) await r.update().catch(() => undefined); } catch { /* ignore */ }
  window.location.reload();
}

async function check() {
  const mine = pageVersion();
  if (!mine) return; // older page or development build
  let server = '';
  try { const r = await fetch('/api/health', { cache: 'no-store' }); if (r.ok) server = String((await r.json()).version || ''); } catch { return; }
  if (!server || server === mine) return;
  let done = ''; try { done = sessionStorage.getItem('pm-reloaded-for') || ''; } catch { /* ignore */ }
  if (!hasUnsavedSale() && done !== server) {
    try { sessionStorage.setItem('pm-reloaded-for', server); } catch { /* ignore */ }
    await reloadToNewVersion();
    return;
  }
  if (pending !== server) { pending = server; window.dispatchEvent(new Event(VERSION_EVENT)); }
}

let started = false;
export function startVersionWatch() {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.setInterval(() => void check(), 60000);
  window.addEventListener('focus', () => void check());
  window.addEventListener('online', () => void check());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void check(); });
  window.setTimeout(() => void check(), 5000);
}
