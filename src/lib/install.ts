/*
 * "Install app" support. Chrome and Edge fire `beforeinstallprompt` when the app can be
 * installed as its own window with a desktop/taskbar icon. We keep the event so a button
 * can show the browser's install dialog later.
 */
type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
let deferred: PromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function initInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as PromptEvent; notify(); });
  window.addEventListener('appinstalled', () => { deferred = null; notify(); });
}
export const isInstalled = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
export const canInstall = () => !!deferred && !isInstalled();
export const isSecureForInstall = () => window.isSecureContext;
export type DeviceKind = 'ios' | 'android' | 'desktop';
export function deviceKind(): DeviceKind {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}
export function onInstallChange(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferred) return 'unavailable';
  const e = deferred;
  await e.prompt();
  const { outcome } = await e.userChoice;
  if (outcome === 'accepted') { deferred = null; notify(); }
  return outcome;
}
