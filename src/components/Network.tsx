import { useCallback, useEffect, useState } from 'react';
import { clientDevices, clientDeviceId, setClientDeviceBlocked, formatDateTime, type ClientDevice } from '@/lib/local-db';
import { useAuth } from '@/lib/auth';
import { Button, Card, CardHeader, Badge, Loading, toast, confirmDialog } from '@/components/ui';
import { RefreshCw } from 'lucide-react';

export function DeviceAccessCard() {
  const { profile, adminCan } = useAuth();
  const canManage = profile?.role === 'admin' && adminCan('admin_device_access');
  const [devices, setDevices] = useState<ClientDevice[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const currentId = clientDeviceId();
  const load = useCallback(async () => {
    setLoading(true);
    try { setDevices(await clientDevices()); setError(null); }
    catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(/This browser needs to refresh to use the current Pharmacy Manager version/i.test(message)
        ? `${message} This is an outdated app tab, not a server outage. Reload this page to load the current version.`
        : message);
    }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const toggle = async (device: ClientDevice) => {
    const blocked = !device.blocked;
    if (blocked && !(await confirmDialog({
      title: 'Block this browser from Pharmacy Manager?',
      message: `This blocks API access and ends its current sign-in. The browser remains blocked after reconnecting or restarting the pharmacy computer. It can be unblocked here from another administrator device.`,
      confirmLabel: 'Block browser',
    }))) return;
    setBusy(device.id);
    try {
      const result = await setClientDeviceBlocked(device.id, blocked);
      setDevices(result.devices);
      toast(blocked ? 'Browser blocked from Pharmacy Manager.' : 'Browser access restored. It must sign in again.', 'success');
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setBusy(null); }
  };
  if (!canManage) return null;
  return (
    <Card>
      <CardHeader title="Device access" subtitle="Block a browser from using this pharmacy link" action={<Button size="sm" variant="ghost" loading={loading} onClick={() => void load()}><RefreshCw size={14} /> Refresh</Button>} />
      <div className="px-4 pb-4 space-y-3 text-sm">
        <p className="text-slate-600">Each browser gets a local ID. Blocking stops that browser from using Pharmacy Manager until an administrator unblocks it here. It does not identify a physical computer by MAC address.</p>
        {error && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">{error}</p>}
        {loading && devices.length === 0 ? <Loading label="Loading devices..." /> : devices.length === 0 ? <p className="text-slate-500">No browsers have connected yet.</p> : (
          <div className="overflow-x-auto"><table className="pm-table"><thead><tr><th>Browser</th><th>Last seen</th><th>Device</th><th>Status</th><th></th></tr></thead>
            <tbody>{devices.map((device) => (
              <tr key={device.id}>
                <td><div className="font-medium text-slate-800">{device.user || 'Browser device'}</div><div className="font-mono text-[0.7rem] text-slate-400">{device.id}{device.id === currentId ? ' · this browser' : ''}</div></td>
                <td className="text-xs text-slate-600"><div>{formatDateTime(device.lastSeen)}</div>{device.address && <div className="text-slate-400">{device.address}</div>}</td>
                <td className="text-xs text-slate-600 max-w-[240px] truncate" title={device.userAgent}>{device.userAgent || '—'}</td>
                <td>{device.blocked ? <Badge color="red">Blocked</Badge> : <Badge color="green">Allowed</Badge>}</td>
                <td className="text-right"><Button size="sm" variant={device.blocked ? 'secondary' : 'danger'} loading={busy === device.id} disabled={busy !== null} onClick={() => void toggle(device)}>{device.blocked ? 'Unblock' : 'Block'}</Button></td>
              </tr>
            ))}</tbody></table></div>
        )}
      </div>
    </Card>
  );
}
