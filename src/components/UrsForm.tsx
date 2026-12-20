import { FormEvent, useEffect, useState } from 'react';
import {
  AlertCircle, Building2, CalendarDays, CheckCircle2, ClipboardList, Loader2, Mail, Phone, Send,
  ShieldCheck, UserRound,
} from 'lucide-react';
import { tenantRequest } from '@/lib/tenant-api';
import { URS_PRIORITIES, ursNeededByDate } from '@/lib/urs';

const TOKEN_PATTERN = /^\/urs\/([A-Za-z0-9_-]{43})\/?$/;
const fieldClass = 'w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:ring-4 focus:ring-brand-100/80';
const buttonClass = 'inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 py-3.5 text-sm font-semibold text-white shadow-lg shadow-brand-900/20 transition hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-60';

type Phase = 'loading' | 'ready' | 'submitted' | 'invalid';

export function UrsForm() {
  const token = TOKEN_PATTERN.exec(window.location.pathname)?.[1] || '';
  const [phase, setPhase] = useState<Phase>('loading');
  const [expiresAt, setExpiresAt] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [priority, setPriority] = useState('normal');
  const [neededBy, setNeededBy] = useState(() => ursNeededByDate('normal'));
  const [fixedPriority, setFixedPriority] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setPhase('invalid');
      setError('Open the form link that Nayotec Solutions sent you.');
      return;
    }
    tenantRequest<{ ok: boolean; expiresAt: string; fixedPriority?: string | null }>(`/api/urs/${token}`, '')
      .then((result) => {
        setExpiresAt(result.expiresAt);
        const fixed = result.fixedPriority && URS_PRIORITIES.some((option) => option.value === result.fixedPriority) ? result.fixedPriority : null;
        setFixedPriority(fixed);
        if (fixed) { setPriority(fixed); setNeededBy(ursNeededByDate(fixed)); }
        setPhase('ready');
      })
      .catch((cause) => { setPhase('invalid'); setError(cause instanceof Error ? cause.message : String(cause)); });
  }, [token]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    const data = new FormData(event.currentTarget);
    setSubmitting(true); setError('');
    try {
      await tenantRequest(`/api/urs/${token}`, '', {
        clientName: data.get('clientName'),
        organization: data.get('organization'),
        email: data.get('email'),
        phone: data.get('phone'),
        service: data.get('service'),
        quantity: Number(data.get('quantity') || 1),
        priority: data.get('priority'),
        neededBy: data.get('neededBy') || '',
        notes: data.get('notes'),
        website: data.get('website'),
      });
      setPhase('submitted');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#f2f6f3] p-3 sm:p-5 lg:p-6">
      <div className="pointer-events-none absolute -left-24 top-10 h-80 w-80 rounded-full bg-brand-200/40 blur-3xl" />
      <div className="pointer-events-none absolute -right-24 bottom-0 h-96 w-96 rounded-full bg-emerald-200/30 blur-3xl" />
      <div className="relative mx-auto w-full max-w-3xl overflow-hidden rounded-[2rem] border border-white/90 bg-white shadow-2xl shadow-slate-900/10">
        <header className="border-b border-slate-100 bg-gradient-to-r from-slate-50 via-white to-teal-50/50 px-5 py-5 sm:px-8">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-50 text-brand-700 ring-1 ring-brand-100"><ClipboardList size={22} /></span>
            <div>
              <div className="font-semibold tracking-tight text-slate-950">Nayotec Solutions</div>
              <div className="text-xs text-slate-500">Client requirement form (URS)</div>
            </div>
          </div>
          <p className="mt-4 max-w-xl text-sm leading-6 text-slate-600">Tell us what you need and how to reach you. Your request goes straight to the Nayotec Solutions team.</p>
          {expiresAt && phase === 'ready' && <p className="mt-2 text-xs text-slate-500">This link expires {new Date(expiresAt).toLocaleString()}.</p>}
        </header>

        <div className="p-5 sm:p-8">
          {phase === 'loading' && <div className="flex items-center gap-2 py-10 text-sm text-slate-500"><Loader2 size={17} className="animate-spin" />Opening the form…</div>}

          {phase === 'invalid' && (
            <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-950">
              <div className="flex items-start gap-3">
                <AlertCircle size={20} className="mt-0.5 shrink-0 text-amber-700" />
                <div>
                  <h1 className="font-semibold">This form link is not available</h1>
                  <p className="mt-1 text-sm leading-6 text-amber-900">{error || 'The link may be invalid, expired, or already submitted.'}</p>
                  <p className="mt-2 text-sm leading-6 text-amber-900">Ask Nayotec Solutions to send you a new link.</p>
                </div>
              </div>
            </div>
          )}

          {phase === 'submitted' && (
            <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-center">
              <CheckCircle2 className="mx-auto text-emerald-600" size={40} />
              <h1 className="mt-3 text-xl font-bold tracking-tight text-emerald-950">Request received</h1>
              <p className="mx-auto mt-1.5 max-w-md text-sm leading-6 text-emerald-900">Thank you. Nayotec Solutions will contact you using the details you provided.</p>
            </div>
          )}

          {phase === 'ready' && (
            <form onSubmit={submit} className="space-y-4">
              {error && <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700"><AlertCircle size={17} className="mt-0.5 shrink-0" /><span>{error}</span></div>}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="urs-client">Your name *</label>
                  <div className="relative"><UserRound size={15} className="pointer-events-none absolute left-3 top-3 text-slate-400" /><input id="urs-client" name="clientName" required minLength={2} maxLength={120} className={`${fieldClass} pl-9`} placeholder="Who should we ask for?" /></div>
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="urs-org">Pharmacy or organization</label>
                  <div className="relative"><Building2 size={15} className="pointer-events-none absolute left-3 top-3 text-slate-400" /><input id="urs-org" name="organization" maxLength={160} className={`${fieldClass} pl-9`} placeholder="Your business name" /></div>
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="urs-email">Email</label>
                  <div className="relative"><Mail size={15} className="pointer-events-none absolute left-3 top-3 text-slate-400" /><input id="urs-email" name="email" type="email" maxLength={254} className={`${fieldClass} pl-9`} placeholder="you@example.com" /></div>
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="urs-phone">Phone</label>
                  <div className="relative"><Phone size={15} className="pointer-events-none absolute left-3 top-3 text-slate-400" /><input id="urs-phone" name="phone" type="tel" maxLength={30} className={`${fieldClass} pl-9`} placeholder="+256 ..." /></div>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="urs-service">What do you need? *</label>
                  <input id="urs-service" name="service" required minLength={2} maxLength={200} className={fieldClass} placeholder="e.g. Pharmacy Manager setup, training, support" />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="urs-quantity">Quantity</label>
                  <input id="urs-quantity" name="quantity" type="number" min={1} max={100000} defaultValue={1} className={fieldClass} />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="urs-priority">Priority</label>
                  {fixedPriority ? (
                    <>
                      <div id="urs-priority" className="rounded-xl border border-slate-200 bg-slate-100 px-3.5 py-2.5 text-sm text-slate-700">
                        {URS_PRIORITIES.find((option) => option.value === fixedPriority)?.label} — {URS_PRIORITIES.find((option) => option.value === fixedPriority)?.timeline.toLowerCase()}
                      </div>
                      <p className="mt-1.5 text-xs text-slate-500">Set by Nayotec Solutions for your request.</p>
                    </>
                  ) : (
                    <>
                      <select id="urs-priority" name="priority" value={priority} onChange={(event) => { setPriority(event.target.value); setNeededBy(ursNeededByDate(event.target.value)); }} className={fieldClass}>
                        {URS_PRIORITIES.map((option) => <option key={option.value} value={option.value}>{option.label} — {option.timeline.toLowerCase()}</option>)}
                      </select>
                      <p className="mt-1.5 text-xs text-slate-500">Choose Urgent only if you cannot keep working until this is solved.</p>
                    </>
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="urs-needed">Needed by *</label>
                  <div className="relative"><CalendarDays size={15} className="pointer-events-none absolute left-3 top-3 text-slate-400" /><input id="urs-needed" name="neededBy" type="date" required value={neededBy} onChange={(event) => setNeededBy(event.target.value)} className={`${fieldClass} pl-9`} /></div>
                  <p className="mt-1.5 text-xs text-slate-500">Suggested from the priority you choose; you can change it.</p>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="urs-notes">Tell us more</label>
                  <textarea id="urs-notes" name="notes" rows={4} maxLength={2000} className={fieldClass} placeholder="Anything else we should know about your request?" />
                </div>
              </div>
              <div className="hidden" aria-hidden="true">
                <label htmlFor="urs-website">Website</label>
                <input id="urs-website" name="website" tabIndex={-1} autoComplete="off" />
              </div>
              <button className={buttonClass} disabled={submitting}>{submitting ? <Loader2 size={17} className="animate-spin" /> : <Send size={16} />}{submitting ? 'Sending…' : 'Send request'}</button>
              <p className="flex items-center justify-center gap-1.5 text-xs text-slate-500"><ShieldCheck size={13} className="text-emerald-600" />This link works once. Your details are only used to handle your request.</p>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
