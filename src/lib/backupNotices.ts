import { apiRequest } from '@/lib/local-db';
import { toast } from '@/components/ui';
import { getAlertPreferences } from '@/lib/alertPreferences';

/* Notices from the server: administrators who look after backups see a message (and a
 * Windows notification, when allowed) when the backup time is reached and when the backup has
 * finished or failed; everyone who can see stock is told when a product falls to or below its
 * minimum stock level. */
export type BackupEvent = { id: number; at: string; audience?: 'backups' | 'stock'; kind: 'started' | 'finished' | 'warning' | 'failed' | 'low_stock' | 'out_of_stock'; product_id?: string; mode: string; message: string; file?: string; folder?: string; size?: number };
export type BackupSettingsInfo = { time: string; time2?: string; folder: string | null; effectiveFolder: string; defaultFolder: string; last: { file?: string; at: string; error?: string; folder?: string } | null; now: string; lastEvent: number; hosted?: boolean };
export type FolderListing = { path: string | null; parent: string | null; dirs: { name: string; path: string }[]; places: { name: string; path: string }[]; drives: { name: string; path: string }[]; sep: string };

export const backupSettings = () => apiRequest<BackupSettingsInfo>('/api/backup/settings');
export const saveBackupSettings = (body: { time?: string; time2?: string; folder?: string | null }) => apiRequest<{ ok: boolean; time: string; time2?: string; folder: string | null; effectiveFolder: string; hosted?: boolean }>('/api/backup/settings', body, 'POST');
export const browseFolders = (p?: string | null) => apiRequest<FolderListing>(`/api/backup/browse${p ? `?path=${encodeURIComponent(p)}` : ''}`);
export const backupNow = () => apiRequest<{ ok: boolean; file: string }>('/api/backup/run', {}, 'POST');

export const notificationsSupported = () => typeof window !== 'undefined' && 'Notification' in window;
export const notificationsAllowed = () => notificationsSupported() && Notification.permission === 'granted';
export async function askNotificationPermission() { if (!notificationsSupported()) return 'unsupported'; try { return await Notification.requestPermission(); } catch { return 'denied'; } }

const TITLES: Record<BackupEvent['kind'], string> = { started: 'Backup started', finished: 'Backup finished', warning: 'Backup saved (check folder)', failed: 'Backup failed', low_stock: 'Low stock', out_of_stock: 'Out of stock' };
function show(e: BackupEvent, openReorder: () => void) {
  const stock = e.kind === 'low_stock' || e.kind === 'out_of_stock';
  const preferences = getAlertPreferences();
  if (e.kind === 'low_stock' && !preferences.lowStock) return;
  if (e.kind === 'out_of_stock' && !preferences.outOfStock) return;
  toast(e.message, e.kind === 'failed' || e.kind === 'warning' || e.kind === 'out_of_stock' ? 'error' : e.kind === 'finished' ? 'success' : stock ? 'warning' : 'info');
  if (notificationsAllowed()) {
    try { const n = new Notification(TITLES[e.kind] || 'Pharmacy Manager', { body: e.message, tag: `pm-notice-${e.id}` }); if (stock) n.onclick = () => { window.focus(); openReorder(); }; } catch { /* not available */ }
  }
  window.dispatchEvent(new CustomEvent(stock ? 'pharmacy-stock-event' : 'pharmacy-backup-event', { detail: e }));
}

/* Polls for new backup notices. Only one open window per browser shows each notice. */
export function watchNotices(openReorder: () => void): () => void {
  let since = -1; let stopped = false;
  const seenKey = 'pm-backup-seen';
  const tick = async () => {
    if (stopped) return;
    try {
      const r = await apiRequest<{ events: BackupEvent[]; last: number }>(`/api/notices?since=${Math.max(0, since)}`);
      if (since >= 0) {
        let seen = 0; try { seen = Number(localStorage.getItem(seenKey) || 0); } catch { /* ignore */ }
        for (const e of r.events) if (e.id > seen) { show(e, openReorder); seen = e.id; }
        try { localStorage.setItem(seenKey, String(seen)); } catch { /* ignore */ }
      } else {
        // First check after opening: do not repeat old notices; a server restart starts again at 1.
        if (r.last >= 0) try { localStorage.setItem(seenKey, String(r.last)); } catch { /* ignore */ }
      }
      since = r.last;
    } catch { /* offline: try later */ }
  };
  void tick();
  const t = window.setInterval(() => void tick(), 15000);
  const now = () => void tick();
  window.addEventListener('pharmacy-backup-check', now);
  return () => { stopped = true; window.clearInterval(t); window.removeEventListener('pharmacy-backup-check', now); };
}
