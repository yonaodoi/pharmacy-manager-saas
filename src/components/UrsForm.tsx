import { FormEvent, type ComponentType, useEffect, useRef, useState } from 'react';
import {
  AlertCircle, ArrowRight, Building2, CalendarDays, Check, CheckCircle2, ClipboardList, Clock,
  FileText, Loader2, Lock, Mail, Phone, Send, ShieldCheck, Sparkles, UserRound, Wand2,
} from 'lucide-react';
import { tenantRequest } from '@/lib/tenant-api';
import { URS_PRIORITIES, ursNeededByDate } from '@/lib/urs';

// Accept older 43-char links and shorter new links.
const TOKEN_PATTERN = /^\/urs\/([A-Za-z0-9_-]{22,64})\/?$/;
const fieldClass = 'w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 hover:border-slate-300 focus:border-[#f28a1f] focus:bg-white focus:ring-4 focus:ring-[#f28a1f]/10 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500';
const labelClass = 'mb-1 block text-[13px] font-medium text-slate-700';
const hintClass = 'mt-1 text-[11px] leading-4 text-slate-500';
const chipButtonClass = 'inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-[#f28a1f]/50 hover:bg-[#fff7ef] hover:text-[#0b2447] disabled:cursor-not-allowed disabled:opacity-60';

type Phase = 'loading' | 'ready' | 'submitted' | 'invalid';
type AssistFields = { clientName: string; organization: string; service: string; quantity: number; priority: string; neededBy: string; notes: string };

function localSuggestion(fields: AssistFields): string {
  const priority = URS_PRIORITIES.find((option) => option.value === fields.priority);
  const parts: string[] = [];
  parts.push(fields.service.trim()
    ? `We would like ${fields.service.trim()}${fields.quantity > 1 ? ` (quantity ${fields.quantity})` : ''}.`
    : 'We would like help with our pharmacy system.');
  if (fields.organization.trim()) parts.push(`Our pharmacy is ${fields.organization.trim()}.`);
  if (priority) parts.push(`Priority: ${priority.label} (${priority.timeline.toLowerCase()}).`);
  if (fields.neededBy) parts.push(`We need it by ${new Date(`${fields.neededBy}T00:00:00`).toLocaleDateString()}.`);
  if (fields.notes.trim()) parts.push(fields.notes.trim());
  parts.push('Please contact us to confirm the details and any training we will need.');
  return parts.join(' ');
}

function tidyNotes(value: string): string {
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned
    .replace(/(^|[.!?]\s+)([a-z])/g, (_match, prefix: string, letter: string) => prefix + letter.toUpperCase())
    .replace(/\s+([.!?,;:])/g, '$1');
}

function RequiredMark() {
  return <span className="text-[#f28a1f]" aria-hidden="true">*</span>;
}

function SectionHeading({ step, title, hint, icon: Icon }: { step: string; title: string; hint: string; icon: ComponentType<{ size?: number | string; className?: string }> }) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#0b2447] text-[11px] font-bold text-white">{step}</span>
      <div className="min-w-0">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold tracking-tight text-slate-900"><Icon size={14} className="text-[#f28a1f]" />{title}</h2>
        <p className="text-[11px] leading-4 text-slate-500">{hint}</p>
      </div>
    </div>
  );
}

export function UrsForm() {
  const token = TOKEN_PATTERN.exec(window.location.pathname)?.[1] || '';
  const formRef = useRef<HTMLFormElement>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [expiresAt, setExpiresAt] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [priority, setPriority] = useState('normal');
  const [neededBy, setNeededBy] = useState(() => ursNeededByDate('normal'));
  const [fixedPriority, setFixedPriority] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [aiAssist, setAiAssist] = useState(false);
  const [assistError, setAssistError] = useState('');
  const [polishing, setPolishing] = useState(false);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Nayotec Solutions — Client Requirement Form';
    return () => { document.title = previousTitle; };
  }, []);

  useEffect(() => {
    if (!token) {
      setPhase('ready');
      return;
    }
    tenantRequest<{ ok: boolean; expiresAt: string; fixedPriority?: string | null; fixedNeededBy?: string | null; aiAssist?: boolean }>(`/api/urs/${token}`, '')
      .then((result) => {
        setExpiresAt(result.expiresAt);
        const fixed = result.fixedPriority && URS_PRIORITIES.some((option) => option.value === result.fixedPriority) ? result.fixedPriority : null;
        setFixedPriority(fixed);
        if (fixed) {
          const date = result.fixedNeededBy && /^\d{4}-\d{2}-\d{2}$/.test(result.fixedNeededBy) ? result.fixedNeededBy : ursNeededByDate(fixed);
          setPriority(fixed);
          setNeededBy(date);
        }
        setAiAssist(Boolean(result.aiAssist));
        setPhase('ready');
      })
      .catch((cause) => { setPhase('invalid'); setError(cause instanceof Error ? cause.message : String(cause)); });
  }, [token]);

  const readFields = (): AssistFields => {
    const data = formRef.current ? new FormData(formRef.current) : new FormData();
    return {
      clientName: String(data.get('clientName') || ''),
      organization: String(data.get('organization') || ''),
      service: String(data.get('service') || ''),
      quantity: Number(data.get('quantity') || 1),
      priority,
      neededBy,
      notes,
    };
  };

  const suggestNotes = () => {
    setAssistError('');
    setNotes(localSuggestion(readFields()));
  };

  const improveNotes = async () => {
    const fields = readFields();
    if (!fields.notes.trim()) {
      setAssistError('Type a few words first, or use "Suggest from my answers".');
      return;
    }
    if (!aiAssist) {
      setNotes(tidyNotes(fields.notes));
      return;
    }
    setPolishing(true); setAssistError('');
    try {
      const result = await tenantRequest<{ suggestion: string }>(`/api/urs/${token}/assist`, '', { mode: 'rephrase', fields });
      setNotes(result.suggestion);
    } catch (cause) {
      setNotes(tidyNotes(fields.notes));
      setAssistError(`${cause instanceof Error ? cause.message : String(cause)} Used basic polishing instead.`);
    } finally {
      setPolishing(false);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    const data = new FormData(event.currentTarget);
    setSubmitting(true); setError('');
    try {
      await tenantRequest(token ? `/api/urs/${token}` : '/api/urs/public', '', {
        clientName: data.get('clientName'),
        organization: data.get('organization'),
        email: data.get('email'),
        phone: data.get('phone'),
        service: data.get('service'),
        quantity: Number(data.get('quantity') || 1),
        priority: data.get('priority') || '',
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

  const fixedOption = fixedPriority ? URS_PRIORITIES.find((option) => option.value === fixedPriority) : null;

  return (
    <main className="min-h-screen bg-[#f5f4f0] text-slate-900">
      <div className="mx-auto w-full max-w-5xl px-4 py-4 sm:px-6 sm:py-6">
        <header className="flex items-center justify-between gap-3">
          <a href="https://nayotecsolutions.com/" className="flex items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#f28a1f]/30" aria-label="Nayotec Solutions">
            <img src="/nayotec-symbol.png" alt="" aria-hidden="true" className="h-8 w-auto" />
            <span className="text-base font-bold tracking-tight text-[#0b2447]">Nayotec <span className="text-[#f28a1f]">Solutions</span></span>
          </a>
          <span className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold text-[#0b2447] sm:inline-flex">
            <ClipboardList size={13} className="text-[#f28a1f]" aria-hidden="true" />Client requirement form
          </span>
        </header>

        <div className="mt-4 grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start lg:gap-5">
          <aside className="rounded-2xl bg-[#0b2447] p-5 text-white shadow-lg shadow-[#0b2447]/15 sm:p-6">
            <p className="inline-flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/70">
              <span className="h-1.5 w-1.5 rounded-full bg-[#f28a1f]" aria-hidden="true" />Requirements first
            </p>
            <h1 className="mt-3 text-2xl font-bold leading-tight tracking-tight sm:text-[1.75rem]">
              Tell us what you need. <span className="text-[#f6a04d]">We&rsquo;ll take it from there.</span>
            </h1>
            <p className="mt-2 text-[13px] leading-6 text-white/72">
              Share your requirement and the Nayotec Solutions team will get back to you with the next steps.
            </p>
            {expiresAt && phase === 'ready' && (
              <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] text-white/75">
                <CalendarDays size={12} className="text-[#f6a04d]" aria-hidden="true" />
                Link expires {new Date(expiresAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
              </p>
            )}

            <ul className="mt-4 space-y-2 border-t border-white/10 pt-4 text-[12px] text-white/75">
              {[
                ['Share your requirement', 'Service, quantity and timeline.'],
                ['We review and confirm', 'We contact you to clarify details.'],
                ['We deliver and train', 'Setup, handover and training.'],
              ].map(([title, body], index) => (
                <li key={title} className="flex gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/10 text-[10px] font-bold text-[#f6a04d]">{index + 1}</span>
                  <span><span className="font-semibold text-white">{title}.</span> {body}</span>
                </li>
              ))}
            </ul>

            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/10 pt-3 text-[11px] text-white/65">
              <span className="inline-flex items-center gap-1.5"><ShieldCheck size={13} className="text-[#f6a04d]" aria-hidden="true" />Private &amp; secure</span>
              <span className="inline-flex items-center gap-1.5"><Clock size={13} className="text-[#f6a04d]" aria-hidden="true" />Reply by email or phone</span>
            </div>
          </aside>

          <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
            {phase === 'loading' && (
              <div className="flex items-center justify-center gap-2 py-16 text-slate-500">
                <Loader2 size={20} className="animate-spin text-[#f28a1f]" aria-hidden="true" />
                <p className="text-sm font-medium">Opening the form…</p>
              </div>
            )}

            {phase === 'invalid' && (
              <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-amber-950">
                <div className="flex items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700"><AlertCircle size={18} aria-hidden="true" /></span>
                  <div>
                    <h1 className="text-base font-bold tracking-tight">This form link is not available</h1>
                    <p className="mt-1 text-sm leading-6 text-amber-900">{error || 'The link may be invalid, expired, or already submitted.'}</p>
                    <p className="mt-1 text-sm leading-6 text-amber-900">Ask Nayotec Solutions to send you a new link.</p>
                    <a href="https://nayotecsolutions.com/#contact" className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#0b2447] px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-[#12315b]">
                      Contact Nayotec Solutions <ArrowRight size={14} aria-hidden="true" />
                    </a>
                  </div>
                </div>
              </div>
            )}

            {phase === 'submitted' && (
              <div role="status" className="py-8 text-center">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 ring-4 ring-emerald-50">
                  <CheckCircle2 className="text-emerald-600" size={28} aria-hidden="true" />
                </span>
                <h1 className="mt-4 text-xl font-bold tracking-tight text-slate-900">Request received</h1>
                <p className="mx-auto mt-1.5 max-w-sm text-sm leading-6 text-slate-600">Thank you. Nayotec Solutions will contact you using the details you provided.</p>
                <div className="mx-auto mt-5 max-w-sm space-y-2.5 rounded-xl border border-slate-100 bg-slate-50/70 p-4 text-left">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">What happens next</p>
                  {[
                    ['We review your requirement', 'Our team reads your request and checks the details.'],
                    ['We get in touch', 'Expect a call or email to confirm scope and pricing.'],
                    ['We schedule the work', 'Delivery, setup and training are planned with you.'],
                  ].map(([title, body], index) => (
                    <div key={title} className="flex gap-2.5">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0b2447] text-[10px] font-bold text-white">{index + 1}</span>
                      <div>
                        <div className="text-[12px] font-semibold text-slate-800">{title}</div>
                        <div className="text-[11px] leading-4 text-slate-500">{body}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {phase === 'ready' && (
              <form ref={formRef} onSubmit={submit} className="space-y-4">
                {error && (
                  <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
                    <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /><span>{error}</span>
                  </div>
                )}

                <div>
                  <SectionHeading step="1" icon={UserRound} title="Your details" hint="So we know who to contact." />
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelClass} htmlFor="urs-client">Your name <RequiredMark /></label>
                      <div className="relative">
                        <UserRound size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                        <input id="urs-client" name="clientName" required minLength={2} maxLength={120} className={`${fieldClass} pl-9`} placeholder="Who should we ask for?" />
                      </div>
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="urs-org">Pharmacy or organization</label>
                      <div className="relative">
                        <Building2 size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                        <input id="urs-org" name="organization" maxLength={160} className={`${fieldClass} pl-9`} placeholder="Your business name" />
                      </div>
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="urs-email">Email</label>
                      <div className="relative">
                        <Mail size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                        <input id="urs-email" name="email" type="email" maxLength={254} className={`${fieldClass} pl-9`} placeholder="you@example.com" />
                      </div>
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="urs-phone">Phone</label>
                      <div className="relative">
                        <Phone size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                        <input id="urs-phone" name="phone" type="tel" maxLength={30} className={`${fieldClass} pl-9`} placeholder="+256 ..." />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="border-t border-slate-100 pt-4">
                  <SectionHeading step="2" icon={ClipboardList} title="What you need" hint="A few details help us route your request." />
                  <div className="mt-3 space-y-3">
                    <div>
                      <label className={labelClass} htmlFor="urs-service">What do you need? <RequiredMark /></label>
                      <div className="relative">
                        <FileText size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                        <input id="urs-service" name="service" required minLength={2} maxLength={200} className={`${fieldClass} pl-9`} placeholder="e.g. Pharmacy Manager setup, training, support" />
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className={labelClass} htmlFor="urs-quantity">Quantity</label>
                        <input id="urs-quantity" name="quantity" type="number" min={1} max={100000} defaultValue={1} className={fieldClass} />
                      </div>
                      <div>
                        <label className={labelClass} htmlFor="urs-needed">Needed by <RequiredMark /></label>
                        <div className="relative">
                          <CalendarDays size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                          <input id="urs-needed" name="neededBy" type="date" required value={neededBy} onChange={(event) => setNeededBy(event.target.value)} disabled={Boolean(fixedPriority)} className={`${fieldClass} pl-9`} />
                        </div>
                        <p className={hintClass}>{fixedPriority ? 'Set by Nayotec Solutions.' : 'Suggested from priority; you can change it.'}</p>
                      </div>
                    </div>

                    <fieldset>
                      <legend className={labelClass}>Priority</legend>
                      {fixedPriority ? (
                        <>
                          <input type="hidden" name="priority" value={fixedPriority} />
                          <div id="urs-priority" className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
                            <Lock size={14} className="text-slate-400" aria-hidden="true" />
                            <span className="font-medium text-slate-900">{fixedOption?.label || fixedPriority}</span>
                            {fixedOption && <span className="text-slate-500 text-xs">· {fixedOption.timeline.toLowerCase()}</span>}
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="grid gap-2 sm:grid-cols-3">
                            {URS_PRIORITIES.map((option) => {
                              const active = priority === option.value;
                              return (
                                <label
                                  key={option.value}
                                  className={`relative flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2.5 transition ${active ? 'border-[#f28a1f] bg-[#fff7ef]' : 'border-slate-200 bg-white hover:border-slate-300'}`}
                                >
                                  <input
                                    type="radio"
                                    name="priority"
                                    value={option.value}
                                    checked={active}
                                    onChange={() => { setPriority(option.value); setNeededBy(ursNeededByDate(option.value)); }}
                                    className="sr-only"
                                  />
                                  <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${active ? 'border-[#f28a1f] bg-[#f28a1f] text-white' : 'border-slate-300 bg-white'}`} aria-hidden="true">
                                    {active && <Check size={10} strokeWidth={3} />}
                                  </span>
                                  <span className="min-w-0">
                                    <span className={`block text-[13px] font-semibold leading-4 ${active ? 'text-[#0b2447]' : 'text-slate-800'}`}>{option.label}</span>
                                    <span className="block text-[11px] leading-4 text-slate-500">{option.timeline}</span>
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                          <p className={hintClass}>Choose Urgent only if you cannot keep working until this is solved.</p>
                        </>
                      )}
                    </fieldset>
                  </div>
                </div>

                <div className="border-t border-slate-100 pt-4">
                  <SectionHeading step="3" icon={Sparkles} title="Tell us more" hint="Optional, but helpful." />
                  <div className="mt-3">
                    <label className="sr-only" htmlFor="urs-notes">Tell us more</label>
                    <textarea id="urs-notes" name="notes" rows={4} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} className={`${fieldClass} min-h-[96px] resize-y leading-5`} placeholder="Anything else we should know about your request?" />
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <button type="button" onClick={suggestNotes} className={chipButtonClass}><Sparkles size={12} aria-hidden="true" />Suggest from my answers</button>
                      <button type="button" onClick={() => void improveNotes()} disabled={polishing} className={chipButtonClass}>
                        {polishing ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : <Wand2 size={12} aria-hidden="true" />}
                        {polishing ? 'Improving…' : aiAssist ? 'Improve with AI' : 'Tidy up'}
                      </button>
                      <span className="text-[11px] text-slate-400">{aiAssist ? 'AI help available.' : 'Manual form.'}</span>
                    </div>
                    {assistError && <p className="mt-1 text-[11px] leading-4 text-amber-700">{assistError}</p>}
                  </div>
                </div>

                <div className="hidden" aria-hidden="true">
                  <label htmlFor="urs-website">Website</label>
                  <input id="urs-website" name="website" tabIndex={-1} autoComplete="off" />
                </div>

                <div className="border-t border-slate-100 pt-4">
                  <button
                    className="group inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0b2447] px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-[#12315b] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#f28a1f]/30 disabled:cursor-not-allowed disabled:opacity-60"
                    disabled={submitting}
                  >
                    {submitting ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
                    {submitting ? 'Sending…' : 'Send request'}
                    {!submitting && <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" aria-hidden="true" />}
                  </button>
                  <p className="mt-2 flex items-start justify-center gap-1.5 text-center text-[11px] leading-4 text-slate-500">
                    <ShieldCheck size={12} className="mt-0.5 shrink-0 text-emerald-600" aria-hidden="true" />
                    This link works once. Your details are only used to handle your request.
                  </p>
                </div>
              </form>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
