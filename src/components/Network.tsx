import { useCallback, useEffect, useRef, useState } from 'react';
import { networkInfo, tailscaleStatus, tailscalePing, NetworkInfo, TailscaleStatus, ClientAddress, ClientDevice, clientDevices, clientDeviceId, setClientDeviceBlocked, formatDateTime, localDb, setupAutoStart, restoreSleep } from '@/lib/local-db';
import { useAuth } from '@/lib/auth';
import { Button, Card, CardHeader, Badge, Loading, toast, confirmDialog } from '@/components/ui';
import { Wifi, Globe, ExternalLink, Copy, RefreshCw, Download, Power, Monitor, Laptop, Smartphone, Server, Loader2, CheckCircle2, AlertTriangle, Lock, MessageCircle, Share2, Mail, MessageSquareText } from 'lucide-react';
import { linkClipboardPayload } from '@/lib/linkClipboard';
import { navigationIndexForKey } from '@/lib/keyboardShortcuts';
import { tailscaleAccessUrl } from '@/lib/networkLinks';

function copyRichLink(text: string) {
  const payload = linkClipboardPayload(text);
  const selection = window.getSelection();
  if (!payload || !selection || typeof document.execCommand !== 'function') return false;
  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-10000px';
  const link = document.createElement('a');
  link.href = payload.href;
  link.textContent = payload.text;
  container.appendChild(link);
  document.body.appendChild(container);
  const previousRanges = Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange());
  try {
    const range = document.createRange();
    range.selectNodeContents(link);
    selection.removeAllRanges();
    selection.addRange(range);
    return document.execCommand('copy');
  } finally {
    selection.removeAllRanges();
    previousRanges.forEach((range) => selection.addRange(range));
    container.remove();
  }
}
const copy = (text: string, label = 'Address copied.') => {
  void (async () => {
    const payload = linkClipboardPayload(text);
    try {
      if (payload && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({
          'text/plain': new Blob([payload.text], { type: 'text/plain' }),
          'text/html': new Blob([payload.html], { type: 'text/html' }),
        })]);
      } else if (payload && copyRichLink(text)) {
        toast(label, 'success');
        return;
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else if (!copyRichLink(text)) {
        toast(text, 'info');
        return;
      }
      toast(label, 'success');
    } catch {
      try {
        if (payload && copyRichLink(text)) { toast(label, 'success'); return; }
        if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); toast(label, 'success'); return; }
      } catch { /* Show the address below so it can still be selected and copied manually. */ }
      toast(text, 'info');
    }
  })();
};
const appUrl = (ip: string, port: number) => `http://${ip}:${port}/`;
const whatsappShareUrl = (url: string) => `https://wa.me/?text=${encodeURIComponent(`Pharmacy Manager link: ${url}`)}`;
async function shareAccessLink(url: string) {
  if (!navigator.share) {
    copy(url, 'System sharing is unavailable here. The access link was copied.');
    return;
  }
  try {
    await navigator.share({ title: 'Pharmacy Manager access link', text: 'Open Pharmacy Manager:', url });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    console.error('Sharing the Pharmacy Manager access link failed:', error);
    copy(url, 'System sharing failed. The access link was copied instead.');
  }
}
function ShareAccessLink({ url }: { url: string }) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const emailUrl = `mailto:?subject=${encodeURIComponent('Pharmacy Manager access link')}&body=${encodeURIComponent(`Open Pharmacy Manager: ${url}`)}`;
  const smsUrl = `sms:?body=${encodeURIComponent(`Pharmacy Manager access link: ${url}`)}`;
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDetailsElement>) => {
    if (!menuRef.current?.open || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = Array.from(menuRef.current.querySelectorAll<HTMLElement>('[data-share-menu-item]'));
    const current = items.indexOf(event.target as HTMLElement);
    const onSummary = event.target === menuRef.current.querySelector('summary');
    const next = onSummary && event.key === 'ArrowDown' ? 0
      : onSummary && event.key === 'ArrowUp' ? items.length - 1
      : navigationIndexForKey(event.key, current, items.length, 'vertical');
    if (next < 0 || next === current) return;
    event.preventDefault();
    items[next]?.focus();
  };
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (menuRef.current?.open && !menuRef.current.contains(event.target as Node)) menuRef.current.open = false;
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && menuRef.current?.open) {
        menuRef.current.open = false;
        menuRef.current.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);
  return (
    <details ref={menuRef} onKeyDown={handleKeyDown} className="relative inline-block">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"><Share2 size={14} /> Share options</summary>
      <div role="group" aria-label="Share options" className="absolute right-0 z-30 mt-1 flex min-w-48 flex-col rounded-lg border border-slate-200 bg-white p-1 shadow-pop">
        <button type="button" data-share-menu-item onClick={() => void shareAccessLink(url)} className="flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs hover:bg-slate-50"><Share2 size={14} /> Share with an app</button>
        <a data-share-menu-item href={whatsappShareUrl(url)} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-md px-2.5 py-2 text-xs hover:bg-slate-50"><MessageCircle size={14} /> WhatsApp</a>
        <a data-share-menu-item href={emailUrl} className="flex items-center gap-2 rounded-md px-2.5 py-2 text-xs hover:bg-slate-50"><Mail size={14} /> Email</a>
        <a data-share-menu-item href={smsUrl} className="flex items-center gap-2 rounded-md px-2.5 py-2 text-xs hover:bg-slate-50"><MessageSquareText size={14} /> Text message</a>
        <button type="button" data-share-menu-item onClick={() => copy(url, 'Access link copied as a hyperlink where supported.')} className="flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs hover:bg-slate-50"><Copy size={14} /> Copy clickable link</button>
      </div>
    </details>
  );
}

function AddressRow({ url, note }: { url: string; note?: string }) {
  return (
    <div className="mt-1 flex items-center gap-1">
      <a href={url} target="_blank" rel="noreferrer" className="flex-1 min-w-0 flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 font-mono text-sm hover:bg-slate-100"><span className="break-all">{url}</span><ExternalLink size={13} className="shrink-0" /></a>
      <ShareAccessLink url={url} />
      {note && <span className="text-xs text-slate-500">{note}</span>}
    </div>
  );
}

const KIND_LABEL: Record<ClientAddress['kind'], string> = { 'this-computer': 'the main computer itself', tailscale: 'Tailscale VPN', lan: 'local Wi-Fi / network', other: 'another network' };
const osIcon = (os: string) => /android|ios|iphone|ipad/i.test(os) ? Smartphone : /windows|macos|darwin/i.test(os) ? Laptop : /linux/i.test(os) ? Server : Monitor;

/** Local LAN link and one separate remote Tailscale link for other tills and laptops. */
export function ConnectDevicesCard() {
  const { profile, adminCan } = useAuth();
  const canManage = profile?.role === 'admin' && adminCan('admin_network');
  const [net, setNet] = useState<NetworkInfo | null>(null);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const load = useCallback(async () => {
    try { setNet(await networkInfo()); setRefreshFailed(false); }
    catch { setRefreshFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { const h = () => void load(); window.addEventListener('pharmacy-network-changed', h); return () => window.removeEventListener('pharmacy-network-changed', h); }, [load]);
  useEffect(() => {
    const h = () => void load();
    window.addEventListener('online', h);
    const timer = window.setInterval(h, 30000);
    return () => { window.removeEventListener('online', h); window.clearInterval(timer); };
  }, [load]);
  const main = net?.primary || null;
  const mainInterface = net?.lan.find((item) => item.address === main);
  const others = (net?.lan || []).filter((l) => l.address !== main && !l.virtual);
  const hotspot = net?.lan.find((item) => item.hotspot);
  const ts = (net?.tailscale || []).filter((ip) => /^\d+\.\d+\.\d+\.\d+$/.test(ip))[0] || null;
  const makeMain = async (ip: string | null) => {
    const { error } = await localDb.from('settings').upsert({ id: 1, preferred_lan_ip: ip }).eq('id', 1);
    if (error) { toast(error.message, 'error'); return; }
    toast(ip ? `${ip} is now the main address. Use it on every device.` : 'The main address is chosen automatically again.', 'success'); void load();
  };
  return (
    <Card><CardHeader title="Nearby devices · local Wi-Fi / LAN" subtitle="For devices on the same network; internet is not required" action={<Button size="sm" variant="ghost" onClick={() => void load()}><RefreshCw size={14} /> Refresh</Button>} />
      <div className="px-4 pb-4 space-y-4 text-sm">
        {refreshFailed && <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{net ? 'Could not refresh network details. The last address is still shown; confirm it on the main computer before sharing.' : 'Could not load network details. Check the main computer connection, then Refresh.'}</p>}
        {net?.networkWarning && <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{net.networkWarning}</p>}
        <div><div className="flex items-center gap-2 font-medium"><Wifi size={15} className="text-brand-600" /> One local address for nearby devices</div>
          {main && net ? <>
            <a href={appUrl(main, net.port)} target="_blank" rel="noreferrer" className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border-2 border-brand-200 bg-brand-50 px-4 py-3 font-mono text-base font-semibold text-brand-800 hover:bg-brand-100"><span className="break-all">{appUrl(main, net.port)}</span><ExternalLink size={15} className="shrink-0" /></a>
            <p className="mt-1 text-xs text-slate-500">Detected on {mainInterface?.hotspot ? 'Windows Mobile Hotspot' : mainInterface?.interface || 'local network'}; port {net.port}. This link works without internet when the host and nearby devices share this network and the host is awake. Guest Wi-Fi may block device-to-device access.{net.preferred === main ? ' Selected by an administrator.' : ''}</p>
            <div className="mt-1.5"><ShareAccessLink url={appUrl(main, net.port)} /></div>
          </> : <p className="text-slate-500 mt-1">{net?.lan.some((item) => item.virtual) ? 'Only virtual network adapters were found, which other devices cannot use. Connect the main computer to Wi-Fi or Ethernet, then Refresh.' : 'No Wi-Fi or Ethernet address found. Connect the main computer to a network, then Refresh.'}</p>}
        </div>
        {net?.client?.kind === 'this-computer' && (
          <div className="rounded-lg border border-sky-200 bg-sky-50/60 p-3">
            <div className="flex items-center gap-2 font-medium"><Wifi size={15} className="text-sky-700" /> Set up nearby Wi-Fi without internet</div>
            <p className="mt-1 text-xs text-slate-600">Use a Wi-Fi router/access point with no internet, or turn on a hotspot on a second phone or computer. Connect the pharmacy computer and each till to that same Wi-Fi/hotspot. Internet access is not required for Pharmacy Manager on the local network.</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs text-slate-600">
              <li>Start the router/access point or the other device's hotspot; its internet/WAN connection may remain offline.</li>
              <li>Connect both this pharmacy computer (the server) and each nearby till/device to that same Wi-Fi/hotspot, or connect the server to that router by Ethernet.</li>
              <li>Click Refresh above and open the displayed Pharmacy network address on each device. If there are multiple addresses, use the one for this shared network.</li>
            </ol>
            {hotspot && <p className="mt-2 rounded bg-white/70 px-2 py-1.5 text-xs text-sky-900">Windows Mobile Hotspot is detected at <code>{hotspot.address}</code>. The local link above is selected for nearby devices.</p>}
            <p className="mt-2 text-xs text-slate-600">If a device cannot connect, check that it is on the same hotspot (not mobile data or guest Wi-Fi) and that hotspot client/AP isolation is off. On Windows, run <code>SETUP_LOCAL_NETWORK.cmd</code> on this computer and approve the firewall prompt. Keep this computer awake.</p>
            {net.keepAwake?.platform === 'win32' && <details className="mt-2 rounded border border-sky-200 bg-white/70 px-2 py-1.5 text-xs text-slate-600">
              <summary className="cursor-pointer font-medium text-sky-900">Windows Mobile Hotspot is not starting?</summary>
              <p className="mt-1">Windows may require an active Ethernet, Wi-Fi, or cellular source connection. If it says none is available, this app cannot bypass that Windows requirement. Use a router/access point without internet as described above, or connect a supported source adapter first.</p>
              <a href="ms-settings:network-mobilehotspot" className="mt-1 inline-flex items-center gap-1 text-sm font-medium text-sky-800 underline">Open Windows Mobile Hotspot settings <ExternalLink size={13} /></a>
            </details>}
          </div>
        )}
        {net && (ts || net.secureUrl)
          ? <SecureAddress net={net} tailscaleIp={ts} />
          : <div><div className="flex items-center gap-2 font-medium"><Globe size={15} className="text-brand-600" /> Remote access · Tailscale</div><p className="text-slate-500 mt-1">Not connected to Tailscale. Sign in below to enable remote access. Nearby devices should use the local link above instead.</p></div>}
        {others.length > 0 && net && (
          <details className="rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-600">
            <summary className="cursor-pointer text-sm font-medium text-slate-700">Other local networks on this computer ({others.length})</summary>
            <p className="mt-2">Use these only if nearby devices are connected to a different network than the selected local link above.</p>
            <ul className="mt-2 space-y-1.5">{others.map((l) => <li key={l.address} className="flex flex-wrap items-center gap-2"><code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">{appUrl(l.address, net.port)}</code><span className="text-slate-500">{l.hotspot ? 'Windows Mobile Hotspot' : l.interface}</span>{canManage && <Button size="sm" variant="ghost" onClick={() => void makeMain(l.address)}>Use as local link</Button>}</li>)}</ul>
            {canManage && net.preferred && <Button size="sm" variant="ghost" className="mt-2" onClick={() => void makeMain(null)}>Choose automatically again</Button>}
          </details>
        )}
        {net?.client && <p className="text-xs text-slate-500">The device you are using now is connected through {KIND_LABEL[net.client.kind]} ({net.client.address}).</p>}
        <KeepServingPanel net={net} canManage={canManage} onChanged={() => void load()} />
        <details className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <summary className="cursor-pointer text-sm font-medium text-slate-800">Nearby phone or tablet cannot connect?</summary>
          <ol className="list-decimal pl-5 mt-2 space-y-1.5">
            <li>Use the local <code>http://…:{net?.port || 4174}/</code> link above and join the same Wi-Fi/router network (not mobile data or guest Wi-Fi).</li>
            <li>On iPhone/iPad, allow the browser's <strong>Local Network</strong> permission in Settings.</li>
            <li>If access is still refused, run <code>SETUP_LOCAL_NETWORK.cmd</code> on the host and approve the Administrator prompt, then retry.</li>
          </ol>
        </details>
      </div>
    </Card>
  );
}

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
        <p className="text-xs text-slate-600">Devices are identified by an app ID stored in that browser, not by MAC address. Clearing browser site data creates a new ID; use trusted Wi-Fi/router controls for stronger device restrictions.</p>
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">{error}</p>}
        {!devices.length && !loading && <p className="text-slate-500">No browsers have connected yet.</p>}
        <ul className="divide-y divide-slate-100">
          {devices.map((device) => {
            const current = device.id === currentId;
            return (
              <li key={device.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-medium text-slate-800">
                    <Monitor size={14} className="text-slate-500" />
                    Browser · {device.id.slice(-8)}
                    {current && <Badge color="green">This device</Badge>}
                    {device.blocked && <Badge color="red">Blocked</Badge>}
                  </div>
                  <div className="mt-1 break-all text-xs text-slate-600">{device.address || 'Network address unavailable'}{device.user ? ` · ${device.user}` : ' · Not signed in'}</div>
                  <div className="mt-0.5 break-all text-[0.68rem] text-slate-500">{device.userAgent || 'Browser'} · Last used {formatDateTime(device.lastSeen)}</div>
                </div>
                <Button size="sm" variant={device.blocked ? 'outline' : 'secondary'} disabled={current || !!busy} loading={busy === device.id} onClick={() => void toggle(device)}>
                  <Lock size={13} /> {device.blocked ? 'Unblock' : 'Block'}
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
    </Card>
  );
}

/** Shows the observed Tailscale URL without changing the host's Tailscale configuration. */
function SecureAddress({ net, tailscaleIp }: { net: NetworkInfo; tailscaleIp: string | null }) {
  const onIt = typeof window !== 'undefined' && window.location.protocol === 'https:';
  const url = tailscaleAccessUrl(net.secureUrl, tailscaleIp, net.port);
  return (
    <div className="rounded-lg border border-brand-200 bg-brand-50/40 p-3">
      <div className="flex items-center gap-2 font-medium"><Lock size={15} className="text-brand-600" /> Tailscale remote access</div>
      {url && <AddressRow url={url} />}
      {net.secureUrl ? (
        <p className="text-xs text-slate-600 mt-1.5">Use this HTTPS link for both nearby tills on the same Tailscale network and remote devices. Open it, sign in, and install/cache the app on every device while the host is awake. If the host sleeps, the cached app keeps POS and customer payments available; each device stores its queue locally and retries syncing when the host returns. Other modules need a live server. Plain HTTP LAN/IP links cannot reliably reopen from cache when the host is off.{onIt ? ' ✓ You are using this secure link now.' : ''}</p>
      ) : (
        <>
        <p className="text-xs text-slate-600 mt-1.5">This is the direct Tailscale IP fallback. Tailscale must be connected on each device, and the host must be powered on with Pharmacy Manager running. HTTPS MagicDNS Serve is not configured.</p>
        <p className="text-xs text-slate-500 mt-1">To configure HTTPS MagicDNS, use the official Tailscale client or CLI in the signed-in desktop session. Pharmacy Manager only reads this setting; after changing it there, click Refresh.</p>
        </>
      )}
    </div>
  );
}

/** Whether the main computer keeps serving tills when its screen locks, sleeps or restarts. */
function KeepServingPanel({ net, canManage, onChanged }: { net: NetworkInfo | null; canManage: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!net?.keepAwake) return null;
  const windows = net.keepAwake.platform === 'win32';
  const onHost = net.client?.kind === 'this-computer';
  const auto = net.autoStart;
  const sleepOff = !!net.powerSetup?.buttons;
  const act = async (what: 'setup' | 'sleep') => {
    setBusy(what);
    try {
      const r = what === 'setup' ? await setupAutoStart() : await restoreSleep();
      toast(r && (r as { elevated?: boolean }).elevated ? 'Done. Click Refresh in a moment.' : 'Click Yes on the Windows prompt on the main computer, then Refresh.', 'info');
      window.setTimeout(onChanged, 8000);
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setBusy(null); }
  };
  const Row = ({ ok, children }: { ok: boolean; children: React.ReactNode }) => <li className="flex items-start gap-2">{ok ? <CheckCircle2 size={15} className="text-brand-600 mt-0.5 shrink-0" /> : <AlertTriangle size={15} className="text-amber-600 mt-0.5 shrink-0" />}<span>{children}</span></li>;
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <div className="flex items-center gap-2 font-medium"><Power size={15} className="text-brand-600" /> When this computer locks</div>
      <ul className="mt-2 space-y-1.5 text-xs text-slate-600">
        <Row ok={net.keepAwake.active || !windows}>{net.keepAwake.active ? 'It stays awake when locked or the screen goes off, so tills can keep using the live server.' : windows ? `Stay-awake is off${net.keepAwake.reason ? ` (${net.keepAwake.reason})` : ''}.` : 'Only needed on Windows.'}</Row>
        {auto?.supported && <Row ok={auto.installed}>{auto.installed ? 'Starts by itself when the computer is switched on.' : 'Does not start by itself yet when the computer is switched on.'}</Row>}
        {windows && <Row ok={!sleepOff}>{sleepOff ? 'The Sleep button is switched off (older setting).' : 'Sleep button works. When asleep or off, live server access stops; an already-open or installed cached POS may queue sales for later sync.'}</Row>}
        <Row ok={!!net.secureUrl}>{net.secureUrl ? 'One HTTPS Tailscale remote link is configured; live data still needs this host and server running. Previously cached POS can queue sales offline.' : 'The direct Tailscale IP fallback is shown above until HTTPS MagicDNS is enabled. Remote live data needs this host and server running.'}</Row>
      </ul>
      <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-600">
        {windows && sleepOff && canManage && <Button size="sm" loading={busy === 'sleep'} onClick={() => void act('sleep')}><Power size={13} /> Restore Sleep button</Button>}
        {auto?.supported && !auto.installed && (canManage && onHost
          ? <Button size="sm" variant="outline" loading={busy === 'setup'} onClick={() => void act('setup')}><Power size={13} /> Start by itself</Button>
          : <span>On the main computer, run <code>SETUP_AUTO_START.cmd</code>.</span>)}
        {windows && sleepOff && !canManage && <span>On the main computer, run <code>RESTORE_SLEEP_BUTTON.cmd</code>.</span>}
      </div>
    </div>
  );
}

/** Observes Tailscale status; account and connection changes stay in the official client. */
export function TailscalePanel() {
  const [st, setSt] = useState<TailscaleStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wasRunning = useRef<boolean | null>(null);
  const [pinging, setPinging] = useState<string | null>(null);
  const [pingResults, setPingResults] = useState<Record<string, { reachable: boolean; message: string }>>({});

  const load = useCallback(async () => {
    try {
      const s = await tailscaleStatus();
      setSt(s); setError(null);
      if (wasRunning.current !== null && wasRunning.current !== (s.state === 'Running')) window.dispatchEvent(new Event('pharmacy-network-changed'));
      if (s.state === 'Running' && wasRunning.current === false) toast('This computer is now connected to Tailscale.', 'success');
      wasRunning.current = s.state === 'Running';
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const polling = st?.state === 'Starting' || st?.state === 'NeedsMachineAuth';
  useEffect(() => { if (!polling) return; const t = window.setInterval(() => void load(), 3000); return () => window.clearInterval(t); }, [polling, load]);

  const testPeer = async (ip: string) => {
    setPinging(ip);
    setPingResults((current) => { const next = { ...current }; delete next[ip]; return next; });
    try { const result = await tailscalePing(ip); setPingResults((current) => ({ ...current, [ip]: result })); }
    catch (e) { setPingResults((current) => ({ ...current, [ip]: { reachable: false, message: e instanceof Error ? e.message : String(e) } })); }
    finally { setPinging(null); }
  };

  const refresh = <Button size="sm" variant="ghost" onClick={() => void load()}><RefreshCw size={14} /> Refresh</Button>;
  const header = <CardHeader title={<span className="flex items-center gap-2"><Globe size={16} className="text-brand-600" /> Tailscale VPN</span>} subtitle="Access from outside the pharmacy" action={refresh} />;
  if (error) return <Card>{header}<p className="px-4 pb-4 text-sm text-slate-600">{error}</p></Card>;
  if (!st) return <Card>{header}<Loading label="Checking Tailscale…" /></Card>;

  const canTest = st.canTest;
  const running = st.state === 'Running';
  const clientPeer = st.client.kind === 'tailscale' ? st.peers?.find((p) => p.ips.includes(st.client.address)) : null;

  let body: React.ReactNode;
  if (!st.installed && st.state !== 'DetectionFailed') {
    body = (
      <div className="space-y-3">
        <p className="flex items-start gap-2 text-amber-800 bg-amber-50 rounded-lg px-3 py-2"><AlertTriangle size={16} className="mt-0.5 shrink-0" /> Tailscale is not installed on this computer ({st.hostname}).</p>
        <ol className="list-decimal pl-5 space-y-1 text-slate-600">
          <li>Download and install Tailscale on this computer.</li>
          <li>Sign in and connect using the official Tailscale client on the main computer, then return here and click <strong>Refresh</strong>.</li>
          <li>Install Tailscale on each remote till or laptop and sign them in to the intended tailnet using the official client.</li>
        </ol>
        <a href={st.downloadUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white px-3.5 py-2 text-sm font-medium"><Download size={15} /> Download Tailscale</a>
      </div>
    );
  } else if (st.state === 'CliUnavailable') {
    body = <div className="space-y-2"><p className="text-amber-800 bg-amber-50 rounded-lg px-3 py-2">{st.message || 'The Tailscale service is installed, but its command-line tool could not be found.'}</p><p className="text-slate-600">Open the official Tailscale app on the main computer to inspect its connection. This status probe cannot confirm the tailnet while the CLI is unavailable; local Wi-Fi access is independent.</p></div>;
  } else if (st.state === 'DetectionFailed') {
    body = <div className="space-y-2"><p className="text-amber-800 bg-amber-50 rounded-lg px-3 py-2">{st.message || 'Pharmacy Manager could not verify the Tailscale installation.'}</p><p className="text-slate-600">This does not prove Tailscale is absent. No account or connection change was made. Do not reinstall based only on this check; open Tailscale and refresh, or ask support to review these diagnostics.</p>{st.diagnostics && <details className="text-xs text-slate-500"><summary className="cursor-pointer">Diagnostic details</summary><dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5"><dt>Process architecture</dt><dd>{st.diagnostics.processArchitecture}</dd><dt>CLI candidates checked</dt><dd>{st.diagnostics.candidatesChecked}</dd><dt>CLI source</dt><dd>{st.diagnostics.executableSource || 'not resolved'}</dd><dt>Windows service check</dt><dd>{st.diagnostics.serviceCheck}</dd></dl></details>}</div>;
  } else if (st.state === 'AccessDenied') {
    body = <div className="space-y-2"><p className="text-amber-800 bg-amber-50 rounded-lg px-3 py-2">{st.message || 'Windows denied Pharmacy Manager permission to run the Tailscale command-line tool.'}</p><p className="text-slate-600">Use the official Tailscale client on the main computer. Pharmacy Manager will not retry with elevated rights or change the account.</p></div>;
  } else if (st.state === 'NotRunning') {
    body = <div className="space-y-2"><p className="text-amber-800 bg-amber-50 rounded-lg px-3 py-2">{st.message || 'The Tailscale service is not running.'}</p><p className="text-slate-600">Open the official Tailscale client on this computer, start or repair its service there, then click Refresh. Pharmacy Manager will not start the service or change its account.</p></div>;
  } else if (running) {
    body = (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2"><Badge color="green"><CheckCircle2 size={12} className="mr-1" /> Connected</Badge>{st.user && <span className="text-slate-600">as <strong>{st.user}</strong></span>}{st.tailnet && st.tailnet !== st.user && <span className="text-slate-500">· network {st.tailnet}</span>}</div>
        <p className="text-sm text-slate-600">For remote use, open the single Tailscale link in <strong>Nearby devices</strong>. It prefers the secure HTTPS address; a raw Tailscale IP is used only when HTTPS Serve is unavailable.</p>
        <div className="text-xs text-slate-500">You are using this screen from {st.client.kind === 'this-computer' ? 'the main computer itself' : <><strong>{clientPeer?.name || st.client.address}</strong> via {KIND_LABEL[st.client.kind]}{clientPeer ? ` (${st.client.address})` : ''}</>}.</div>
        <div>
            <div className="text-xs font-medium text-slate-500 mb-1">Devices on this Tailscale network ({st.peers?.length || 0})</div>
            {st.peers?.length ? (
              <div className="overflow-x-auto"><table className="pm-table"><thead><tr><th>Device</th><th>Tailscale IP (diagnostic)</th><th>Status / test</th></tr></thead>
                <tbody>{st.peers.map((p) => { const Icon = osIcon(p.os); return (
                  <tr key={p.dnsName || p.name}>
                    <td><div className="flex items-center gap-2"><Icon size={15} className="text-slate-400 shrink-0" /><div><div className="font-medium">{p.name}{clientPeer === p && <span className="text-xs text-brand-700 ml-1">(you)</span>}</div><div className="text-xs text-slate-500">{[p.os, p.user].filter(Boolean).join(' · ')}</div></div></div></td>
                    <td className="font-mono text-sm whitespace-nowrap">{p.ips.length ? p.ips.join(', ') : '-'}</td>
                    <td><div className="flex flex-wrap items-center gap-2">{p.online ? <Badge color="green">Online</Badge> : <span className="text-xs text-slate-500">Offline{p.lastSeen ? ` · seen ${formatDateTime(p.lastSeen)}` : ''}</span>}
                      {canTest && p.ips[0] && <Button size="sm" variant="outline" loading={pinging === p.ips[0]} disabled={!!pinging} onClick={() => void testPeer(p.ips[0])}>Test VPN link</Button>}
                    </div>{p.ips[0] && pingResults[p.ips[0]] && <p className={`mt-1 text-xs ${pingResults[p.ips[0]].reachable ? 'text-emerald-700' : 'text-amber-700'}`}>{pingResults[p.ips[0]].message}</p>}</td>
                  </tr>); })}</tbody></table></div>
            ) : <p className="text-slate-500">No other devices yet. Install Tailscale on a till or laptop and sign in with {st.user ? <strong>{st.user}</strong> : 'the same account'}.</p>}
        </div>
      </div>
    );
  } else if (st.state === 'Stopped') {
    body = (
      <div className="space-y-3">
        <p className="text-slate-600">Tailscale is signed in{st.user ? <> as <strong>{st.user}</strong></> : ''} but switched off, so remote devices cannot reach this computer.</p>
        <p className="text-slate-600">Open the official Tailscale client in the signed-in desktop session, choose <strong>Connect</strong>, then click Refresh here.</p>
      </div>
    );
  } else if (st.state === 'NeedsMachineAuth') {
    body = (
      <div className="space-y-2">
        <p className="flex items-center gap-2 text-amber-800 bg-amber-50 rounded-lg px-3 py-2"><Loader2 size={14} className="animate-spin" /> Signed in. Waiting for approval on Tailscale.</p>
        <p className="text-slate-600">The Tailscale account owner must approve it at <a className="underline" href="https://login.tailscale.com/admin/machines" target="_blank" rel="noreferrer">login.tailscale.com/admin/machines</a>.</p>
      </div>
    );
  } else if (st.state === 'Starting') {
    body = <p className="text-slate-600">Tailscale is starting. Wait a few seconds, then click Refresh.</p>;
  } else {
    body = (
      <div className="space-y-3">
        <p className="text-slate-600">This computer ({st.hostname}) is not signed in to Tailscale. Use the official Tailscale client on the main computer to sign in, then click Refresh.</p>
      </div>
    );
  }

  return (
    <Card>{header}
      <div className="px-4 pb-4 text-sm space-y-3">
        {body}
        <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-950 space-y-1.5">
          <p>Pharmacy Manager reads Tailscale status and can test a listed peer; it does not sign in, sign out, switch accounts, connect/disconnect, or change Serve settings. The account page below is for web sign-in and administration; it does not sign this Windows computer into Tailscale.</p>
          {st.platform === 'win32' && <p>On Windows, the pharmacy server may run as a background service under a different Windows user. Tailscale may reject profile changes with “the target profile does not belong to the user.” This app will not bypass that ownership check.</p>}
          {st.client.kind === 'tailscale' && <p>You're viewing Pharmacy Manager through Tailscale. Changing its account in the official client can disconnect this page; use the main computer or its local Wi-Fi connection for the change.</p>}
          <p>{st.platform === 'darwin' ? 'Open the Tailscale menu-bar app.' : st.platform === 'win32' ? 'Open the Tailscale icon near the Windows clock (it may be under the ^ arrow).' : 'Open the Tailscale desktop app from the system menu.'} Sign in or switch this device there, then return here and select <strong>Refresh</strong>.</p>
          <a href="https://login.tailscale.com/admin/machines" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium text-sky-800 underline underline-offset-2"><ExternalLink size={13} /> Open Tailscale sign-in / account page</a>
        </div>
        {st.installed && st.version && <p className="text-[0.7rem] text-slate-400">Tailscale {st.version.split('-')[0]} on {st.hostname}</p>}
      </div>
    </Card>
  );
}
