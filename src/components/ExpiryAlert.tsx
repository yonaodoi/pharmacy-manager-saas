/* eslint-disable react-refresh/only-export-components */
import { useCallback, useEffect, useState } from 'react';
import { localDb, daysUntil, formatDate, formatNumber, todayKey } from '@/lib/local-db';
import { useAuth } from '@/lib/auth';
import { useAppName } from '@/lib/appName';
import { Button, Modal, Badge } from '@/components/ui';
import { BellRing, Bell } from 'lucide-react';
import { playChime } from '@/lib/sound';

type Item = { id: string; batch_no: string; expiry_date: string; quantity_base: number; product: { name: string; base_unit: string; sell_unit?: string; sell_to_base?: number; track_expiry?: boolean | null } | null; days: number };

/*
 * Daily expiry alert: the first time each day that someone opens the system, a pop-up lists every
 * batch in stock that has expired or expires within the chosen window (default 60 days = 2 months).
 * A bell in the top bar shows the count and reopens the list at any time. Where the browser allows
 * it (the main computer, or an installed app), a desktop notification is shown as well.
 */
export function useExpiryAlert() {
  const { profile, settings, hasPermission } = useAuth();
  // The bell is always shown in the top bar; the automatic daily pop-up can be switched off
  // (Admin Controls → Business) and only opens for people who look after stock.
  const enabled = !!profile;
  const popup = settings.expiry_popup_enabled !== false && (profile?.role === 'admin' || hasPermission('can_manage_products'));
  const days = Math.max(1, Number(settings.expiry_popup_days) || 60);
  const [items, setItems] = useState<Item[] | null>(null);
  const [open, setOpenState] = useState(false);
  // Like a phone notification: the number on the bell counts only alerts not yet looked at.
  // Opening the list clears it; a batch that newly comes into the window (or newly expires)
  // makes the number come back. Remembered per person on this device.
  const seenKey = profile ? `pm-expiry-seen-${profile.id}` : '';
  const alertKey = (b: Item) => `${b.id}:${b.days < 0 ? 'expired' : 'soon'}`;
  const [seen, setSeen] = useState<Set<string>>(() => new Set());
  useEffect(() => { if (!seenKey) return; try { setSeen(new Set(JSON.parse(localStorage.getItem(seenKey) || '[]'))); } catch { setSeen(new Set()); } }, [seenKey]);
  const markSeen = useCallback((list: Item[] | null) => {
    if (!list || !seenKey) return;
    const next = new Set(list.map(alertKey));
    setSeen(next);
    try { localStorage.setItem(seenKey, JSON.stringify([...next])); } catch { /* ignore */ }
  }, [seenKey]);
  const setOpen = useCallback((v: boolean) => setOpenState(v), []);

  const load = useCallback(async () => {
    const { data } = await localDb.from('batches').select('*, product:products(name, base_unit, sell_unit, sell_to_base, track_expiry)').gt('quantity_base', 0);
    const list = ((data || []) as Omit<Item, 'days'>[])
      .filter((b) => b.expiry_date && b.product?.track_expiry !== false && (b as unknown as { status?: string }).status !== 'disposed')
      .map((b) => ({ ...b, days: daysUntil(b.expiry_date) ?? 9999 }))
      .filter((b) => b.days <= days)
      .sort((a, b) => a.days - b.days);
    setItems(list);
    return list;
  }, [days]);

  useEffect(() => {
    if (!enabled || !profile) return;
    let alive = true;
    void load().then((list) => {
      if (!alive || !list.length || !popup) return;
      const key = `pm-expiry-alert-${profile.id}`;
      let last: string | null = null; try { last = localStorage.getItem(key); } catch { /* ignore */ }
      if (last === todayKey()) return;
      try { localStorage.setItem(key, todayKey()); } catch { /* ignore */ }
      playChime();
      setOpen(true); markSeen(list);
      const expired = list.filter((x) => x.days < 0).length;
      try {
        if ('Notification' in window && Notification.permission === 'granted') {
          new Notification('Expiry alert', { body: `${list.length} batch${list.length === 1 ? '' : 'es'} expiring within ${days} days${expired ? ` (${expired} already expired)` : ''}.`, icon: '/icon-192.png', tag: 'pm-expiry' });
        }
      } catch { /* notifications not available */ }
    });
    const t = window.setInterval(() => void load(), 30 * 60000);
    return () => { alive = false; window.clearInterval(t); };
  }, [enabled, popup, profile, load, days, setOpen, markSeen]);

  const unseen = (items || []).filter((b) => !seen.has(alertKey(b))).length;
  const openList = async () => { const list = await load(); markSeen(list); setOpenState(true); };
  return { enabled, items, open, setOpen, days, reload: load, unseen, openList };
}

export function ExpiryBell({ alert }: { alert: ReturnType<typeof useExpiryAlert> }) {
  if (!alert.enabled) return null;
  const n = alert.items?.length || 0;
  const fresh = alert.unseen;
  return (
    <Button size="sm" variant="outline" onClick={() => void alert.openList()} title={n ? `${n} batch(es) expired or expiring within ${alert.days} days${fresh ? ` - ${fresh} new` : ''}` : `Nothing expires within ${alert.days} days`} aria-label={`Expiry alerts: ${fresh} new`}>
      {fresh ? <BellRing size={15} className="text-amber-600" /> : <Bell size={15} />}
      {fresh > 0 && <span className="rounded-full bg-amber-500 px-1.5 text-[0.7rem] font-semibold text-white">{fresh}</span>}
    </Button>
  );
}

export function ExpiryAlertModal({ alert, onOpenProducts }: { alert: ReturnType<typeof useExpiryAlert>; onOpenProducts: () => void }) {
  const appName = useAppName();
  const [perm, setPerm] = useState<string>(() => ('Notification' in window ? Notification.permission : 'unsupported'));
  if (!alert.open || !alert.items) return null;
  const items = alert.items;
  const expired = items.filter((x) => x.days < 0);
  const soon = items.filter((x) => x.days >= 0);
  const qty = (b: Item) => {
    const per = Number(b.product?.sell_to_base) || 1;
    return per > 1 && b.product?.sell_unit ? `${formatNumber(b.quantity_base / per)} ${b.product.sell_unit}` : `${formatNumber(b.quantity_base)} ${b.product?.base_unit || ''}`;
  };
  const row = (b: Item) => (
    <tr key={b.id}>
      <td><div className="font-medium text-slate-900">{b.product?.name || 'Unknown product'}</div><div className="text-xs text-slate-500">Batch {b.batch_no}</div></td>
      <td className="num">{qty(b)}</td>
      <td className="whitespace-nowrap">{formatDate(b.expiry_date)}</td>
      <td>{b.days < 0 ? <Badge color="red">Expired {Math.abs(b.days)}d ago</Badge> : b.days <= 30 ? <Badge color="red">{b.days === 0 ? 'Today' : `${b.days} days`}</Badge> : <Badge color="amber">{b.days} days</Badge>}</td>
    </tr>
  );
  return (
    <Modal open onClose={() => alert.setOpen(false)} title="Expiry alert" subtitle={`Medicines expired or expiring within ${alert.days} days - ${items.length} batch${items.length === 1 ? '' : 'es'}`} size="lg"
      footer={<>
        {perm === 'default' && <Button variant="ghost" className="mr-auto" onClick={async () => { try { setPerm(await Notification.requestPermission()); } catch { /* ignore */ } }}><Bell size={14} /> Also notify me on this device</Button>}
        <Button variant="outline" onClick={() => { alert.setOpen(false); onOpenProducts(); }}>Open Products &amp; Stock</Button>
        <Button onClick={() => alert.setOpen(false)}>OK</Button>
      </>}>
      {items.length === 0 ? <p className="text-sm text-slate-600">Good news - nothing expires within {alert.days} days.</p> : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">Sell these first, return them, or dispose of expired stock in <strong>Products &amp; Stock → Expired batches</strong>. This list opens once a day; the bell at the top shows it again.</p>
          <div className="max-h-[55vh] overflow-auto rounded-lg border border-slate-200"><table className="pm-table">
            <thead><tr><th>Medicine</th><th className="num">In stock</th><th>Expiry</th><th>Status</th></tr></thead>
            <tbody>{expired.map(row)}{soon.map(row)}</tbody>
          </table></div>
          {perm === 'denied' && <p className="text-xs text-slate-500">Notifications are blocked for {appName} in this browser's settings.</p>}
        </div>
      )}
    </Modal>
  );
}
