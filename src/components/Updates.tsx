import { useCallback, useEffect, useRef, useState } from 'react';
import { updateStatus, updateAction, uploadUpdate, serverVersion, scanForUpdates, localDb, UpdateStatus, UpdateInfo, formatDateTime } from '@/lib/local-db';
import { useAuth } from '@/lib/auth';
import { canInstall, isInstalled, onInstallChange, promptInstall, deviceKind, DeviceKind } from '@/lib/install';
import { Button, Card, CardHeader, Badge, Loading, Input, toast, confirmDialog } from '@/components/ui';
import { Download, Upload, FolderOpen, CheckCircle2, XCircle, Loader2, Circle, RotateCcw, Trash2, Search, MonitorDown, Copy } from 'lucide-react';

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

export function InstallAppCard() {
  const [, force] = useState(0);
  useEffect(() => onInstallChange(() => force((x) => x + 1)), []);
  const installed = isInstalled();
  const kind = deviceKind();
  const [show, setShow] = useState<DeviceKind>(kind);
  const tab = (k: DeviceKind, label: string) => <button type="button" onClick={() => setShow(k)} aria-pressed={show === k} className={`px-3 py-1.5 text-xs font-medium rounded-md ${show === k ? 'bg-white shadow-sm text-slate-900' : 'text-slate-600 hover:text-slate-900'}`}>{label}</button>;
  return (
    <Card><CardHeader title="Install on this device" subtitle="Opens like an app" />
      <div className="px-4 pb-4 text-sm space-y-3">
        {installed ? <p className="flex items-center gap-2 text-brand-700"><CheckCircle2 size={16} /> Already installed - you are using the app.</p>
          : canInstall() ? <Button onClick={async () => { const r = await promptInstall(); if (r === 'accepted') toast('Installed. Open it from the desktop, Start menu or home screen.', 'success'); }}><MonitorDown size={16} /> Install app</Button> : null}
        {!installed && (
          <div className="space-y-2 text-slate-600">
            <div className="inline-flex gap-1 rounded-lg bg-slate-100 p-1">{tab('ios', 'iPhone / iPad')}{tab('android', 'Android')}{tab('desktop', 'Computer')}</div>
            {show === 'ios' && <ol className="list-decimal pl-5 space-y-1">
              <li>Open the system's address in <strong>Safari</strong> (e.g. <code>http://192.168.1.20:4174</code> - see Admin Controls → Network &amp; VPN on the main computer).</li>
              <li>Tap the <strong>Share</strong> button (square with an arrow), then <strong>Add to Home Screen</strong> → <strong>Add</strong>.</li>
              <li>Open it from the new icon on the home screen.</li>
            </ol>}
            {show === 'android' && <ol className="list-decimal pl-5 space-y-1">
              <li>Open the system's address in <strong>Chrome</strong>.</li>
              <li>Tap the menu <strong>⋮</strong> → <strong>Add to Home screen</strong> (or <strong>Install app</strong>) → <strong>Add</strong>.</li>
              <li>Open it from the new icon.</li>
            </ol>}
            {show === 'desktop' && <ol className="list-decimal pl-5 space-y-1">
              <li>Open this page in <strong>Google Chrome</strong> or <strong>Microsoft Edge</strong>.</li>
              <li>Chrome: menu <strong>⋮ → Cast, save and share → Install page as app</strong> (or <em>Create shortcut…</em> and tick <em>Open as window</em>).</li>
              <li>Edge: menu <strong>… → Apps → Install this site as an app</strong>.</li>
              <li className="list-none -ml-5 text-xs text-slate-500">On the main computer itself, use <code>http://127.0.0.1:4174</code> - the Install button appears automatically.</li>
            </ol>}
          </div>
        )}
      </div>
    </Card>
  );
}

export function UpdatesPanel() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [justAdded, setJustAdded] = useState<string | null>(null);
  const [checkErrors, setCheckErrors] = useState<Record<string, string>>({});
  const logRef = useRef<HTMLPreElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => { try { setStatus(await updateStatus()); } catch (e) { if (!restarting) toast(e instanceof Error ? e.message : String(e), 'error'); } }, [restarting]);
  useEffect(() => { void load(); }, [load]);
  // "Install now" from the New version ready message: check the file, then ask to install.
  useEffect(() => {
    let name = ''; try { name = sessionStorage.getItem('pm-install-file') || ''; sessionStorage.removeItem('pm-install-file'); } catch { /* ignore */ }
    if (!name) return;
    void (async () => {
      try { const info = await updateAction<UpdateInfo>('inspect', { name }); await load(); await install(name, info); }
      catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const active = status?.state === 'running' || status?.state === 'restarting';
  useEffect(() => { if (!active) return; const t = window.setInterval(() => void load(), 1500); return () => window.clearInterval(t); }, [active, load]);
  useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight; }, [status?.log.length]);

  // When the server restarts, wait for it to come back, then reload the page with the new version.
  useEffect(() => {
    if (status?.state !== 'restarting' || restarting) return;
    setRestarting(true);
    const before = status.from;
    let tries = 0;
    const t = window.setInterval(async () => {
      tries++;
      const v = await serverVersion();
      if (v && (v !== before || tries > 20)) { window.clearInterval(t); toast(`Now running version ${v}. Reloading…`, 'success'); window.setTimeout(() => window.location.reload(), 1200); }
      if (tries > 120) { window.clearInterval(t); toast('Not back yet. Start it from the desktop shortcut.', 'error'); }
    }, 1500);
  }, [status?.state, status?.from, restarting]);

  const changed = () => window.dispatchEvent(new Event('pharmacy-updates-changed'));
  const upload = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.zip')) { toast('Choose the update .zip file.', 'error'); return; }
    setBusy('upload'); setProgress(0);
    try {
      const r = await uploadUpdate(file, setProgress);
      setProgress(null); setJustAdded(r.name); changed();
      await load();
      await check(r.name, true);
    }
    catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setBusy(null); setProgress(null); }
  };
  const check = async (name: string, afterUpload = false) => {
    setBusy(`check:${name}`);
    try {
      const info = await updateAction<UpdateInfo>('inspect', { name });
      setCheckErrors((m) => { const n = { ...m }; delete n[name]; return n; });
      await load();
      toast(afterUpload ? `${name} uploaded and checked - click Install update.` : `${name}: version ${info.version}. Ready to install.`, 'success');
    }
    catch (e) { const msg = e instanceof Error ? e.message : String(e); setCheckErrors((m) => ({ ...m, [name]: msg })); toast(msg, 'error'); await load(); }
    finally { setBusy(null); }
  };
  const install = async (name: string, info: UpdateInfo | null) => {
    const ok = await confirmDialog({ title: 'Install this update?', confirmLabel: 'Install update', message: (
      <div className="space-y-2">
        <p>From <strong>{info?.current || status?.current}</strong> to <strong>{info?.version || 'the version in ' + name}</strong>.</p>
        <p>Backed up and tested first. If a check fails, nothing changes.</p>
        <p>Tills go offline for a few seconds while it restarts. <strong>Finish any sale in progress first.</strong></p>
        {info?.warning && <p className="text-amber-800 bg-amber-50 rounded-lg px-3 py-2">{info.warning}</p>}
      </div>
    ) });
    if (!ok) return;
    setBusy(`install:${name}`);
    try { await updateAction('install', { name }); setJustAdded(null); await load(); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setBusy(null); }
  };
  const rollback = async (id: string, version: string) => {
    if (!(await confirmDialog({ title: `Roll back to ${version}?`, message: 'The previous version comes back. Data stays.', confirmLabel: 'Roll back', danger: true }))) return;
    try { await updateAction('rollback', { id }); await load(); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };
  const remove = async (name: string) => {
    if (!(await confirmDialog({ title: `Delete ${name}?`, message: 'Removes the file from the updates folder.', confirmLabel: 'Delete', danger: true }))) return;
    try { await updateAction('delete', { name }); if (justAdded === name) setJustAdded(null); changed(); await load(); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };

  const scanNow = async () => {
    setBusy('scan');
    try {
      const r = await scanForUpdates(); await load(); changed();
      toast(r.found.length ? `Found ${r.found.map((f) => f.name).join(', ')}. Click Install update.` : r.error ? r.error : 'No newer update found.', r.found.length ? 'success' : r.error ? 'error' : 'info');
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setBusy(null); }
  };

  if (!status) return <Loading />;
  const stepIcon = (s: string) => s === 'done' ? <CheckCircle2 size={16} className="text-brand-600" /> : s === 'failed' ? <XCircle size={16} className="text-red-600" /> : s === 'running' ? <Loader2 size={16} className="animate-spin text-sky-600" /> : <Circle size={16} className="text-slate-300" />;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card><CardHeader title="Program version" />
          <div className="px-4 pb-4 text-sm space-y-3">
            <div className="text-2xl font-semibold text-slate-900">{status.current}</div>
            <div>
              <div className="text-xs font-medium text-slate-500 mb-1 flex items-center gap-1"><FolderOpen size={13} /> Updates folder on the main computer</div>
              <div className="flex items-center gap-2"><code className="flex-1 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 break-all text-xs">{status.updatesFolder}</code><Button size="sm" variant="ghost" title="Copy path" onClick={() => { void navigator.clipboard?.writeText(status.updatesFolder).then(() => toast('Folder path copied.', 'success')).catch(() => undefined); }}><Copy size={14} /></Button></div>
              <p className="text-xs text-slate-500 mt-1">Copy update .zip files into this folder (e.g. from a USB stick or WhatsApp download), or use <strong>Upload update file</strong> below from any device.</p>
            </div>
          </div>
        </Card>
        <InstallAppCard />
      </div>
      <AutoUpdateCard status={status} busy={busy === 'scan'} onScan={() => void scanNow()} onSaved={() => void load()} />

      {(status.state !== 'idle') && (
        <Card className={status.state === 'failed' ? 'border-red-200' : ''}>
          <CardHeader title={status.state === 'failed' ? 'Update stopped - nothing was changed' : status.state === 'restarting' ? 'Restarting with the new version…' : `Installing ${status.to}…`} subtitle={status.file ? `${status.file} · from ${status.from} to ${status.to}` : `from ${status.from} to ${status.to}`} />
          <div className="px-4 pb-4 grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-4">
            <ul className="space-y-2 text-sm">{status.steps.map((s) => <li key={s.name} className="flex items-center gap-2">{stepIcon(s.status)}<span className={s.status === 'pending' ? 'text-slate-400' : 'text-slate-800'}>{s.name}</span></li>)}</ul>
            <div>
              {status.error && <p className="mb-2 text-sm text-red-800 bg-red-50 rounded-lg px-3 py-2">{status.error}</p>}
              <pre ref={logRef} className="h-64 overflow-auto rounded-lg bg-slate-900 text-slate-100 text-[0.72rem] leading-relaxed p-3 whitespace-pre-wrap">{status.log.join('\n') || 'Starting…'}</pre>
            </div>
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="Update files" subtitle="Upload, then Install" action={<>
          <Button variant="ghost" size="sm" onClick={() => void load()}><Search size={14} /> Look in folder again</Button>
          <Button loading={busy === 'upload'} disabled={active} onClick={() => fileRef.current?.click()}><Upload size={15} /> Upload update file</Button>
          <input ref={fileRef} type="file" accept=".zip,application/zip" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }} />
        </>} />
        {progress !== null && (
          <div className="mx-4 mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
            <div className="flex justify-between mb-1"><span>Uploading update file…</span><span className="font-medium">{Math.round(progress * 100)}%</span></div>
            <div className="h-2 rounded-full bg-slate-200 overflow-hidden"><div className="h-full bg-brand-600 transition-all" style={{ width: `${Math.round(progress * 100)}%` }} /></div>
          </div>
        )}
        {(() => {
          const f = justAdded ? status.files.find((x) => x.name === justAdded) : null;
          if (!f || active) return null;
          const err = checkErrors[f.name];
          const checking = busy === `check:${f.name}`;
          return (
            <div className={`mx-4 mb-3 rounded-xl border-2 px-4 py-3 ${err ? 'border-red-200 bg-red-50' : 'border-brand-300 bg-brand-50'}`}>
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex-1 min-w-0 text-sm">
                  <div className="font-semibold text-slate-900 flex items-center gap-2">{checking ? <Loader2 size={16} className="animate-spin text-sky-600" /> : err ? <XCircle size={16} className="text-red-600" /> : <CheckCircle2 size={16} className="text-brand-600" />} {checking ? 'Upload complete - checking the file…' : err ? 'Uploaded, but the check found a problem' : 'Update uploaded and ready to install'}</div>
                  <div className="text-slate-600 break-all mt-0.5">{f.name}{f.inspected ? <> · version <strong>{f.inspected.version}</strong> (now {status.current})</> : ''}</div>
                  {err && <div className="text-red-800 mt-1">{err}</div>}
                </div>
                <div className="flex gap-2 shrink-0">
                  <Button size="lg" loading={busy === `install:${f.name}`} disabled={checking} onClick={() => void install(f.name, f.inspected)}><Download size={16} /> Install update</Button>
                  <Button variant="ghost" onClick={() => setJustAdded(null)}>Later</Button>
                </div>
              </div>
            </div>
          );
        })()}
        {status.files.length === 0 ? (
          <div className="px-4 pb-6 text-sm text-slate-500">No update files yet. Put the update .zip in the updates folder shown above, then click <strong>Look in folder again</strong> - or click <strong>Upload update file</strong>.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {status.files.map((f) => (
              <div key={f.name} className="px-4 py-3 flex flex-col md:flex-row md:items-start gap-3">
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-slate-900 break-all">{f.name} {f.newer === false && <Badge color="gray">Installed or older</Badge>}{f.newer === true && !f.inspected && <Badge color="green">New</Badge>}</div>
                  <div className="text-xs text-slate-500">{mb(f.size)} · added {formatDateTime(f.modified)}</div>
                  {checkErrors[f.name] && !f.inspected && <div className="mt-2 text-xs text-red-800 bg-red-50 rounded px-2 py-1">{checkErrors[f.name]}</div>}
                  {f.inspected && (
                    <div className="mt-2 text-sm space-y-1">
                      <div>New version: <strong>{f.inspected.version}</strong> {f.inspected.version === f.inspected.current ? <Badge color="amber">Same as installed</Badge> : <Badge color="green">Checked</Badge>}</div>
                      {f.inspected.warning && <div className="text-xs text-amber-800 bg-amber-50 rounded px-2 py-1">{f.inspected.warning}</div>}
                      {f.inspected.notes && <details className="text-xs text-slate-600"><summary className="cursor-pointer">What's new</summary><pre className="whitespace-pre-wrap mt-1 font-sans">{f.inspected.notes}</pre></details>}
                    </div>
                  )}
                </div>
                <div className="flex gap-2 shrink-0">
                  <Button size="sm" variant="outline" loading={busy === `check:${f.name}`} disabled={active} onClick={() => void check(f.name)}>Check</Button>
                  <Button size="sm" loading={busy === `install:${f.name}`} disabled={active || busy === `check:${f.name}`} title={f.inspected ? undefined : 'The file is checked automatically before installing'} onClick={() => void install(f.name, f.inspected)}><Download size={14} /> Install update</Button>
                  <Button size="sm" variant="ghost" disabled={active} onClick={() => void remove(f.name)} title="Delete file"><Trash2 size={14} /></Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card><CardHeader title="Previous versions" subtitle="Go back if an update has problems" />
        {status.rollbacks.length === 0 ? <p className="px-4 pb-4 text-sm text-slate-500">None yet.</p> : (
          <div className="divide-y divide-slate-100">{status.rollbacks.map((r) => <div key={r.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-sm"><span><strong>{r.version}</strong> <span className="text-slate-500">· saved {formatDateTime(r.created)}</span></span><Button size="sm" variant="outline" disabled={active} onClick={() => void rollback(r.id, r.version)}><RotateCcw size={14} /> Roll back</Button></div>)}</div>
        )}
      </Card>
    </div>
  );
}

/* Updates are found by themselves: in Downloads / Desktop / WhatsApp folders on the main
 * computer, and (optional) from an online link the supplier publishes. */
function AutoUpdateCard({ status, busy, onScan, onSaved }: { status: UpdateStatus; busy: boolean; onScan: () => void; onSaved: () => void }) {
  const { adminCan } = useAuth();
  const [url, setUrl] = useState(status.updateUrl || '');
  const [saving, setSaving] = useState(false);
  useEffect(() => { setUrl(status.updateUrl || ''); }, [status.updateUrl]);
  const f = status.finder;
  const save = async () => {
    const v = url.trim();
    if (v && !/^https?:\/\//i.test(v)) { toast('The link must start with https://', 'error'); return; }
    setSaving(true);
    const { error } = await localDb.from('settings').upsert({ id: 1, update_url: v || null }).eq('id', 1);
    setSaving(false);
    if (error) { toast(error.message, 'error'); return; }
    toast(v ? 'Saved. Checked every 30 minutes.' : 'Online link removed.', 'success'); onSaved();
  };
  return (
    <Card><CardHeader title="Find updates automatically" subtitle="Checked every 30 minutes" action={<Button size="sm" loading={busy} onClick={onScan}><Search size={14} /> Check now</Button>} />
      <div className="px-4 pb-4 text-sm space-y-3">
        <p className="text-slate-600">Save the update zip anywhere in <strong>Downloads</strong>, <strong>Desktop</strong> or <strong>Documents</strong> on the main computer (WhatsApp and browser downloads go there). It is found by itself and <strong>Update ready</strong> appears.</p>
        <div className="text-xs text-slate-500">{f?.at ? `Last checked ${formatDateTime(f.at)}` : 'Not checked yet'}{f?.searched?.length ? ` · ${f.searched.length} folders` : ''}{f?.found?.length ? ` · found ${f.found.map((x) => x.name).join(', ')}` : ''}{f?.online?.upToDate ? ' · online: up to date' : ''}</div>
        {f?.error && <p className="text-xs text-red-700">{f.error}</p>}
        {adminCan('admin_settings') && (
          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] gap-2 items-end">
            <Input label="Online update link (optional)" placeholder="https://…/latest.json" value={url} onChange={(e) => setUrl(e.target.value)} hint="From your system supplier. New versions download by themselves." />
            <Button variant="outline" loading={saving} onClick={() => void save()} className="mb-5">Save</Button>
          </div>
        )}
      </div>
    </Card>
  );
}
