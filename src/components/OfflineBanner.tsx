import { useEffect, useState } from 'react';
import { WifiOff, RefreshCw, CheckCircle2, ShoppingCart, AlertTriangle } from 'lucide-react';
import { Button, toast, confirmDialog } from '@/components/ui';
import { isServerOnline, OFFLINE_EVENT, pendingSales, syncQueue, checkConnection, QueuedSale, discardQueued } from '@/lib/offline';
import { formatUGX, formatDateTime } from '@/lib/local-db';

/** Shown on every screen when the main computer cannot be reached, or offline sales are waiting. */
export function OfflineBanner({ onOpenPos, isPos }: { onOpenPos: () => void; isPos: boolean }) {
  const [online, setOnline] = useState(isServerOnline());
  const [queue, setQueue] = useState<QueuedSale[]>(pendingSales());
  const [busy, setBusy] = useState(false);
  const [offlineShellReady, setOfflineShellReady] = useState<boolean | null>(null);
  useEffect(() => {
    const h = () => { setOnline(isServerOnline()); setQueue(pendingSales()); };
    const synced = (e: Event) => {
      const r = (e as CustomEvent).detail as { sent: number; warnings: string[] };
      toast(`${r.sent} offline sale${r.sent === 1 ? '' : 's'} sent to the main computer.${r.warnings.length ? ` Check: ${r.warnings.slice(0, 2).join(' · ')}` : ''}`, r.warnings.length ? 'info' : 'success');
    };
    window.addEventListener(OFFLINE_EVENT, h);
    window.addEventListener('pharmacy-offline-synced', synced);
    const appStatus = (event: Event) => setOfflineShellReady((event as CustomEvent<{ ready?: boolean }>).detail?.ready === true);
    const workerMessage = (event: MessageEvent) => { if (event.data?.type === 'pm-offline-app-status') setOfflineShellReady(event.data.ready === true); };
    window.addEventListener('pm-offline-app-status', appStatus);
    if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', workerMessage);
    const inspectCache = async () => {
      if (!window.isSecureContext || !('serviceWorker' in navigator) || !('caches' in window)) { setOfflineShellReady(false); return; }
      const registration = await navigator.serviceWorker.getRegistration().catch(() => undefined);
      const cachedIndex = await caches.match('/index.html').catch(() => undefined);
      setOfflineShellReady(!!registration?.active && !!cachedIndex);
    };
    void inspectCache();
    return () => {
      window.removeEventListener(OFFLINE_EVENT, h);
      window.removeEventListener('pharmacy-offline-synced', synced);
      window.removeEventListener('pm-offline-app-status', appStatus);
      if ('serviceWorker' in navigator) navigator.serviceWorker.removeEventListener('message', workerMessage);
    };
  }, []);
  const failed = queue.filter((q) => q.last_error && !/cannot reach/i.test(q.last_error));
  // Keep the screen clear when the host is merely unreachable: the banner is only
  // needed when there are offline sales/payments waiting (or just synced).
  if (!queue.length) return null;
  const nSales = queue.filter((q) => q.kind !== 'payment').length; const nPays = queue.length - nSales;
  const waiting = [nSales ? `${nSales} sale${nSales === 1 ? '' : 's'}` : '', nPays ? `${nPays} customer payment${nPays === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
  const sendNow = async () => {
    setBusy(true);
    try {
      if (!(await checkConnection())) { toast('Main computer still off. Sales stay saved here.', 'info'); return; }
      const r = await syncQueue();
      if (!r.sent && r.failed) toast('Some offline sales could not be recorded - see the reason below.', 'error');
    } finally { setBusy(false); }
  };
  const discard = async (q: QueuedSale) => {
    if (!(await confirmDialog({ title: `Delete offline sale ${q.offline_ref}?`, message: `${formatUGX(q.total)} · ${q.summary}. It will not be recorded. Only do this if you have recorded the sale another way.`, confirmLabel: 'Delete', danger: true }))) return;
    if (!discardQueued(q.offline_id)) toast('Could not remove the offline sale from this device. It is still queued.', 'error');
  };
  return (
    <div className={`mb-4 rounded-xl border px-4 py-3 text-sm ${online ? 'border-sky-200 bg-sky-50 text-sky-900' : 'border-amber-300 bg-amber-50 text-amber-900'}`} role="status">
      <div className="flex flex-wrap items-center gap-2">
        {online ? <CheckCircle2 size={17} /> : <WifiOff size={17} />}
        <div className="flex-1 min-w-[14rem]">
          {online
            ? <><strong>Connected again.</strong> {waiting} made offline {queue.length === 1 ? 'is' : 'are'} waiting to be sent.</>
            : <><strong>Main computer offline.</strong> You can still sell, check stock and take customer payments{queue.length ? ` (${waiting} saved here)` : ''}. They are sent when it is back.</>}
        </div>
        {!online && !isPos && <Button size="sm" onClick={onOpenPos}><ShoppingCart size={14} /> Go to POS</Button>}
        {queue.length > 0 && <Button size="sm" variant="outline" loading={busy} onClick={() => void sendNow()}><RefreshCw size={14} /> Send now</Button>}
      </div>
      {!online && <p className="mt-2 text-xs">{offlineShellReady === true ? 'This device has a cached app copy. Sales are stored locally and will sync automatically when the main computer returns.' : offlineShellReady === false ? 'This browser cannot confirm an offline app copy. Keep this tab open. To reopen while the host is off, connect using the HTTPS address (nearby or remote), sign in, and install/cache the app while the server is awake.' : 'Sales queued here will sync automatically when the main computer returns. Keep this tab open while offline readiness is checked.'}</p>}
      {failed.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs">
          {failed.map((q) => <li key={q.offline_id} className="flex flex-wrap items-center gap-2"><AlertTriangle size={12} className="text-red-600" /><span><strong>{q.offline_ref}</strong> ({formatDateTime(q.created_at)}, {formatUGX(q.total)}): {q.last_error}</span><button type="button" className="text-red-700 hover:underline" onClick={() => void discard(q)}>Delete</button></li>)}
        </ul>
      )}
    </div>
  );
}
