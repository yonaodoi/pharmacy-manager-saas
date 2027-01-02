export const APP_ICON_KEY = 'pm-app-icon';
export function getAppIcon(): string | null { try { return localStorage.getItem(APP_ICON_KEY); } catch { return null; } }
export function applyAppIcon(dataUrl: string | null) {
  const href = dataUrl || '/icon-192.png';
  const links = Array.from(document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"], link[rel="shortcut icon"]')) as HTMLLinkElement[];
  if (links.length === 0) {
    const link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
    links.push(link);
  }
  for (const link of links) link.href = href;
}
export function setAppIcon(dataUrl: string | null) {
  try { if (dataUrl) localStorage.setItem(APP_ICON_KEY, dataUrl); else localStorage.removeItem(APP_ICON_KEY); } catch { /* ignore */ }
  applyAppIcon(dataUrl);
  window.dispatchEvent(new Event('pharmacy-app-icon-changed'));
}
