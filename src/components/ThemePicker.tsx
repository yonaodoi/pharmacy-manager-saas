import { useState } from 'react';
import { useAuth } from '@/lib/auth';
import { localDb } from '@/lib/local-db';
import { THEMES, resolveTheme, deviceTheme, setDeviceTheme, applyTheme, DEFAULT_THEME } from '@/lib/theme';
import { Button, CollapsibleSection, toast } from '@/components/ui';
import { Check, MonitorSmartphone } from 'lucide-react';

/** Colour theme choice: for this device, or (administrators) for every device in the pharmacy. */
export function ThemePicker() {
  const { settings, adminCan, refreshSettings } = useAuth();
  const [local, setLocal] = useState<string | null>(deviceTheme());
  const current = local || settings.theme || DEFAULT_THEME;
  const [custom, setCustom] = useState(current.startsWith('custom:') ? current.slice(7) : '#0d9488');
  const [busy, setBusy] = useState(false);
  const canShare = adminCan('admin_settings');

  const choose = (id: string) => { setDeviceTheme(id); setLocal(id); applyTheme(id); window.dispatchEvent(new Event('pharmacy-theme-changed')); };
  const followPharmacy = () => { setDeviceTheme(null); setLocal(null); window.dispatchEvent(new Event('pharmacy-theme-changed')); toast('This device now follows the pharmacy colour.', 'success'); };
  const shareAll = async () => {
    setBusy(true);
    const { error } = await localDb.from('settings').update({ theme: current }).eq('id', 1);
    setBusy(false);
    if (error) { toast(error.message, 'error'); return; }
    setDeviceTheme(null); setLocal(null);
    await refreshSettings();
    window.dispatchEvent(new Event('pharmacy-settings-updated'));
    toast(`${resolveTheme(current).name} is now the colour on every device.`, 'success');
  };

  const Swatch = ({ id }: { id: string }) => {
    const t = resolveTheme(id);
    const on = current === id;
    return (
      <button type="button" onClick={() => choose(id)} aria-pressed={on} className={`group rounded-xl border-2 p-1.5 text-left transition ${on ? 'border-brand-600 ring-2 ring-brand-200' : 'border-slate-200 hover:border-slate-300'}`}>
        <div className="flex h-12 overflow-hidden rounded-lg">
          <div className="w-1/3" style={{ background: t.sidebar }} />
          <div className="flex-1 flex flex-col justify-center gap-1 px-2" style={{ background: t.bg }}>
            <div className="h-2.5 w-3/4 rounded" style={{ background: t.brand[6] }} />
            <div className="h-1.5 w-1/2 rounded" style={{ background: t.brand[2] }} />
          </div>
        </div>
        <div className="mt-1.5 flex items-center justify-between px-0.5 text-xs font-medium text-slate-700">{t.name}{on && <Check size={13} className="text-brand-700" />}</div>
      </button>
    );
  };

  return (
    <CollapsibleSection id="settings-appearance-theme" title="Colour theme" subtitle="Colours of the app">
      <div className="px-4 pb-4 space-y-4">
        <div className="max-h-[55vh] overflow-y-auto overscroll-contain touch-pan-y pr-1">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{THEMES.map((t) => <Swatch key={t.id} id={t.id} />)}</div>
        </div>
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-50 px-3 py-2">
          <label className="flex items-center gap-2 text-sm text-slate-700">Your own colour
            <input type="color" value={custom} onChange={(e) => setCustom(e.target.value)} className="h-8 w-12 cursor-pointer rounded border border-slate-300 bg-white p-0.5" aria-label="Pick a colour" />
          </label>
          <Button size="sm" variant="outline" onClick={() => choose(`custom:${custom.toLowerCase()}`)}>Use this colour</Button>
          <span className="text-xs text-slate-500">e.g. your logo colour</span>
        </div>
        <div className="text-xs text-slate-500 flex items-start gap-2"><MonitorSmartphone size={14} className="mt-0.5 shrink-0" />
          <span>{local ? <>This device uses its own colour. {settings.theme !== undefined && <button type="button" className="text-brand-700 underline" onClick={followPharmacy}>Use the pharmacy colour instead</button>}</> : 'This device follows the pharmacy colour.'}</span>
        </div>
        {canShare && <Button loading={busy} disabled={!local || local === settings.theme} onClick={() => void shareAll()} title={!local ? 'Pick a colour first' : undefined}>Use this colour on all devices</Button>}
      </div>
    </CollapsibleSection>
  );
}
