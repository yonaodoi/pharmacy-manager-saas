import { VENDOR, waLink } from '@/lib/vendor';
import { useAppName } from '@/lib/appName';
import { Card, CardHeader } from '@/components/ui';
import { Mail, Phone, MessageCircle } from 'lucide-react';

const tel = (p: string) => `tel:${p.replace(/\s/g, '')}`;

/** One-line credit for the bottom of screens. `dark` is for the dark panels. */
export function VendorCredit({ dark = false, className = '' }: { dark?: boolean; className?: string }) {
  const appName = useAppName();
  const link = dark ? 'text-white/70 hover:text-white underline-offset-2 hover:underline' : 'text-slate-600 hover:text-brand-700 underline-offset-2 hover:underline';
  return (
    <div className={`text-[0.72rem] leading-relaxed ${dark ? 'text-white/45' : 'text-slate-400'} ${className}`}>
      {appName} is designed and supported by <strong className={dark ? 'text-white/75' : 'text-slate-600'}>{VENDOR.name}</strong>
      {' '}<span className="whitespace-nowrap">· <a className={link} href={`mailto:${VENDOR.email}`}>{VENDOR.email}</a></span>
      {' '}<span className="whitespace-nowrap">· Call/WhatsApp</span>
      {VENDOR.phones.map((p, i) => <span key={p}>{' '}<span className="whitespace-nowrap">{i ? '/ ' : ''}<a className={link} href={waLink(p)} target="_blank" rel="noreferrer">{p}</a></span></span>)}
    </div>
  );
}

/** Admin Controls → About: contact card for support, training and new systems. */
export function AboutCard({ version }: { version?: string | null }) {
  const appName = useAppName();
  const row = 'flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2.5 hover:bg-slate-50';
  const hello = `Hello ${VENDOR.name}, I am using ${appName} and would like to ask about…`;
  return (
    <Card><CardHeader title={`About ${appName}`} subtitle={version ? `Version ${version}` : undefined} />
      <div className="px-4 pb-4 space-y-3 text-sm">
        <p className="text-slate-600">Designed, built and supported by <strong className="text-slate-900">{VENDOR.name}</strong> - inventory and patient management systems for pharmacies, drugshops, clinics, medical centres and hospitals. Contact us for support, staff training, more computers, or a system for another facility. Both numbers are on <strong>WhatsApp</strong>.</p>
        <a className={row} href={`mailto:${VENDOR.email}?subject=${encodeURIComponent(appName)}`}><Mail size={16} className="text-brand-600" /><span><span className="block text-xs text-slate-500">Email</span>{VENDOR.email}</span></a>
        {VENDOR.phones.map((p) => (
          <div key={p} className="grid grid-cols-2 gap-2">
            <a className={row} href={waLink(p, hello)} target="_blank" rel="noreferrer"><MessageCircle size={16} className="text-brand-600" /><span><span className="block text-xs text-slate-500">WhatsApp</span>{p}</span></a>
            <a className={row} href={tel(p)}><Phone size={16} className="text-brand-600" /><span><span className="block text-xs text-slate-500">Call</span>{p}</span></a>
          </div>
        ))}
      </div>
    </Card>
  );
}
