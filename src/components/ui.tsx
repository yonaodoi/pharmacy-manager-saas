/* eslint-disable react-refresh/only-export-components */
import { defaultTemplateId, templateList } from '@/lib/letterhead';
import { useAuth } from '@/lib/auth';
import { ReactNode, useState, useRef, useEffect, useLayoutEffect, useCallback, createContext, useContext, useId } from 'react';
import { formatPhone } from '@/lib/phone';
import { createPortal } from 'react-dom';
import { Download, FileText, FileSpreadsheet, ChevronDown, Search, X, CheckCircle2, AlertTriangle, Info, Loader2, Inbox, Printer } from 'lucide-react';
import { ExportColumn, ExportOptions, exportAll } from '@/lib/exports';
import { todayKey } from '@/lib/local-db';
import { playFeedbackTone } from '@/lib/sound';
import { navigationIndexForKey } from '@/lib/keyboardShortcuts';

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={cx('bg-white rounded-2xl border border-slate-200/80 shadow-card', className)}>{children}</div>;
}
export function CardHeader({ title, subtitle, action }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 pb-3">
      <div className="min-w-0"><h3 className="font-semibold text-slate-900 leading-tight">{title}</h3>{subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}</div>
      {action && <div className="flex items-center gap-2">{action}</div>}
    </div>
  );
}
export function CollapsibleSection({ id, title, subtitle, children, className = '', defaultOpen = true, action }: {
  id: string;
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  className?: string;
  defaultOpen?: boolean;
  action?: ReactNode;
}) {
  const contentId = useId();
  const storageKey = `pharmacy-section:${id}`;
  const [open, setOpen] = useState(() => {
    try {
      const saved = typeof window === 'undefined' ? null : window.localStorage.getItem(storageKey);
      return saved === null ? defaultOpen : saved === 'true';
    } catch {
      return defaultOpen;
    }
  });
  const toggle = () => setOpen((current) => {
    const next = !current;
    try { window.localStorage.setItem(storageKey, String(next)); } catch { /* Storage may be unavailable in private or restricted contexts. */ }
    return next;
  });
  return (
    <section className={cx('bg-white rounded-2xl border border-slate-200/80 shadow-card', className)} data-testid={`collapsible-${id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <button type="button" className="inline-flex items-center gap-2 text-left font-semibold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-md" aria-expanded={open} aria-controls={contentId} aria-label={`${open ? 'Collapse' : 'Expand'} ${title}`} onClick={toggle}>
            <ChevronDown size={16} className={cx('shrink-0 text-slate-500 transition-transform', !open && '-rotate-90')} />
            <span>{title}</span>
          </button>
          {subtitle && <p className="mt-0.5 pl-6 text-xs text-slate-500">{subtitle}</p>}
        </div>
        {action && <div className="flex items-center gap-2">{action}</div>}
      </div>
      <div id={contentId} hidden={!open} className="border-t border-slate-100">{children}</div>
    </section>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'outline' | 'success';
export function Button({ children, variant = 'primary', size = 'md', className = '', loading = false, ...props }: { children: ReactNode; variant?: ButtonVariant; size?: 'sm' | 'md' | 'lg'; loading?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const variants: Record<ButtonVariant, string> = {
    primary: 'bg-brand-600 hover:bg-brand-700 text-white shadow-sm',
    success: 'bg-brand-600 hover:bg-brand-700 text-white shadow-sm',
    secondary: 'bg-slate-100 hover:bg-slate-200 text-slate-800',
    danger: 'bg-red-600 hover:bg-red-700 text-white shadow-sm',
    ghost: 'hover:bg-slate-100 text-slate-700',
    outline: 'border border-slate-300 bg-white hover:bg-slate-50 text-slate-700',
  };
  const sizes = { sm: 'text-xs px-2.5 py-1.5 gap-1.5', md: 'text-sm px-3.5 py-2 gap-2', lg: 'text-base px-5 py-2.5 gap-2' };
  return (
    <button type="button" className={cx('inline-flex items-center justify-center font-medium rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed select-none whitespace-nowrap', variants[variant], sizes[size], className)} disabled={loading || props.disabled} {...props}>
      {loading && <Loader2 size={14} className="animate-spin" />}{children}
    </button>
  );
}

const fieldClass = 'w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-50 disabled:text-slate-500';
function Label({ text, required, htmlFor }: { text?: string; required?: boolean; htmlFor?: string }) {
  if (!text) return null;
  return <label htmlFor={htmlFor} className="block text-[0.8rem] font-medium text-slate-700 mb-1">{text}{required && <span className="text-red-600" aria-hidden="true"> *</span>}</label>;
}
export function Input({ label, hint, required, className = '', inputClassName = '', ...props }: { label?: string; hint?: ReactNode; inputClassName?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const auto = useId(); const id = props.id || auto;
  return (
    <div className={className}>
      <Label text={label} required={required} htmlFor={id} />
      <input className={cx(fieldClass, props.type === 'number' && 'tabular', inputClassName)} required={required} {...props} id={id} />
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
/** Phone box: tidies the number when the user leaves the box ("0778453970" -> "+256 778 453 970"). */
export function PhoneInput({ value, onChange, ...props }: { label?: string; hint?: ReactNode; className?: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return <Input type="tel" inputMode="tel" autoComplete="tel" {...props} value={value} onChange={(e) => onChange(e.target.value)} onBlur={() => { const f = formatPhone(value); if (f !== value) onChange(f); }} placeholder={props.placeholder || '+256 7XX XXX XXX'} />;
}

export function Select({ label, hint, required, className = '', children, ...props }: { label?: string; hint?: ReactNode; children: ReactNode } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  const auto = useId(); const id = props.id || auto;
  return (
    <div className={className}>
      <Label text={label} required={required} htmlFor={id} />
      <select className={fieldClass} required={required} {...props} id={id}>{children}</select>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
export function Textarea({ label, className = '', ...props }: { label?: string } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <div className={className}><Label text={label} /><textarea className={fieldClass} {...props} /></div>;
}
export function Checkbox({ label, description, checked, onChange, disabled }: { label: ReactNode; description?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className={cx('text-sm', disabled && 'opacity-60')}>
      <div className="inline-flex items-start gap-3">
        <input id={id} type="checkbox" className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-brand-600" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <label htmlFor={id} className={cx('font-medium text-slate-800', !disabled && 'cursor-pointer')}>{label}</label>
      </div>
      {description && <div className="ml-7 text-xs text-slate-500 mt-0.5">{description}</div>}
    </div>
  );
}
export function SearchInput({ value, onChange, placeholder, className = '', autoFocus, onKeyDown, inputRef }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; autoFocus?: boolean; onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>; inputRef?: React.Ref<HTMLInputElement> }) {
  return (
    <div className={cx('relative', className)}>
      <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
      <input ref={inputRef} autoFocus={autoFocus} value={value} onKeyDown={onKeyDown} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={cx(fieldClass, 'pl-9 pr-8')} />
      {value && <button type="button" aria-label="Clear search" onClick={() => onChange('')} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"><X size={14} /></button>}
    </div>
  );
}

const badgeColors = { gray: 'bg-slate-100 text-slate-700 ring-slate-200', green: 'bg-brand-50 text-brand-700 ring-brand-200', emerald: 'bg-brand-50 text-brand-700 ring-brand-200', blue: 'bg-sky-50 text-sky-700 ring-sky-200', red: 'bg-red-50 text-red-700 ring-red-200', amber: 'bg-amber-50 text-amber-800 ring-amber-200', violet: 'bg-violet-50 text-violet-700 ring-violet-200' } as const;
export function Badge({ children, color = 'gray' }: { children: ReactNode; color?: keyof typeof badgeColors }) {
  return <span className={cx('inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium ring-1 ring-inset whitespace-nowrap', badgeColors[color])}>{children}</span>;
}

export function Modal({ open, onClose, title, subtitle, children, size = 'md', footer }: { open: boolean; onClose: () => void; title: string; subtitle?: ReactNode; children: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' | 'full'; footer?: ReactNode }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseCallbackRef = useRef(onClose);
  const closeRef = useRef<() => void>(() => {});
  const closeTimerRef = useRef<number | null>(null);
  const [closing, setClosing] = useState(false);
  const titleId = useId();
  const close = useCallback(() => {
    if (closing) return;
    setClosing(true);
    const delay = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 120;
    closeTimerRef.current = window.setTimeout(() => onCloseCallbackRef.current(), delay);
  }, [closing]);
  useEffect(() => { onCloseCallbackRef.current = onClose; }, [onClose]);
  useEffect(() => { closeRef.current = close; }, [close]);
  useEffect(() => { if (open) { setClosing(false); closeTimerRef.current = null; } }, [open]);
  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const getFocusable = () => panel ? Array.from(panel.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'))
      .filter((el) => !el.closest('[hidden], [aria-hidden="true"], [inert]') && el.getClientRects().length > 0) : [];
    const focusFrame = window.requestAnimationFrame(() => {
      const focusable = getFocusable();
      const target = focusable.find((el) => el.hasAttribute('autofocus')) || focusable[0] || panel;
      target?.focus();
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { closeRef.current(); return; }
      if (e.key !== 'Tab' || !panel) return;
      const focusable = getFocusable();
      if (!focusable.length) { e.preventDefault(); panel.focus(); return; }
      const first = focusable[0]; const last = focusable[focusable.length - 1];
      if (e.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => {
      window.cancelAnimationFrame(focusFrame);
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open]);
  if (!open) return null;
  const sizes = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-3xl', xl: 'max-w-5xl', full: 'max-w-7xl' };
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center p-2 sm:p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className={cx('pm-modal-backdrop fixed inset-0 bg-slate-900/45', closing && 'pm-modal-backdrop-closing')} onClick={close} />
    <div ref={panelRef} tabIndex={-1} className={cx('pm-modal-panel relative bg-white rounded-2xl shadow-pop w-full my-1 sm:my-3 flex flex-col max-h-[calc(100vh-1rem)] sm:max-h-[calc(100vh-2rem)]', sizes[size], closing && 'pm-modal-panel-closing')}>
      <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-100">
          <div><h3 id={titleId} className="font-semibold text-slate-900 text-base">{title}</h3>{subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}</div>
          <button type="button" onClick={close} aria-label="Close" className="text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg p-1.5 -mr-1.5"><X size={18} /></button>
        </div>
        <div className="pm-modal-content px-4 sm:px-5 py-3.5 overflow-y-auto">{children}</div>
        {footer && <div data-modal-footer className="px-4 sm:px-5 py-2.5 border-t border-slate-100 bg-slate-50/70 rounded-b-2xl flex flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function EmptyState({ message, action, icon }: { message: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="text-center py-14 px-4 text-slate-500 text-sm">
      <div className="w-11 h-11 rounded-full bg-slate-100 mx-auto mb-3 flex items-center justify-center text-slate-400">{icon || <Inbox size={20} />}</div>
      <div className="max-w-md mx-auto">{message}</div>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> {label}</div>;
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="relative flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-5 px-5 py-4 bg-white rounded-2xl border border-slate-200 shadow-sm">
      <span aria-hidden="true" className="absolute left-0 top-4 bottom-4 w-1 rounded-r-full bg-brand-500" />
      <div className="min-w-0 pl-1">
        <h1 className="text-2xl font-semibold text-slate-900 tracking-tight leading-tight">{title}</h1>
        {subtitle && <p className="text-sm text-slate-500 mt-1 max-w-[68ch] leading-5 [overflow-wrap:anywhere]">{subtitle}</p>}
      </div>
      {action && <div className="flex items-center gap-2 flex-wrap shrink-0">{action}</div>}
    </div>
  );
}

const toneMap = { emerald: 'text-brand-700', green: 'text-brand-700', amber: 'text-amber-700', red: 'text-red-700', gray: 'text-slate-800', blue: 'text-sky-700' } as const;
export function StatPill({ label, value, tone = 'gray', hint }: { label: string; value: ReactNode; tone?: keyof typeof toneMap; hint?: ReactNode }) {
  return (
    <div className="bg-white rounded-xl border border-slate-200/80 shadow-card px-4 py-3 min-w-0">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={cx('text-lg font-semibold tabular mt-0.5 break-words', toneMap[tone])}>{value}</div>
      {hint && <div className="text-xs text-slate-400 mt-0.5">{hint}</div>}
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: ReactNode; hidden?: boolean }[]; value: T; onChange: (v: T) => void }) {
  const visibleTabs = tabs.filter((tab) => !tab.hidden);
  const tabIdPrefix = useId();
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const current = visibleTabs.findIndex((tab) => tab.id === (event.target as HTMLElement).dataset.tabId);
    if (current < 0) return;
    const next = navigationIndexForKey(event.key, current, visibleTabs.length, 'horizontal');
    if (next === current || next < 0) return;
    event.preventDefault();
    const tab = visibleTabs[next];
    document.getElementById(`${tabIdPrefix}-${tab.id}`)?.focus();
    onChange(tab.id);
  };
  return (
    <div className="inline-flex max-w-full flex-wrap gap-1.5 p-1 bg-white border border-slate-200 rounded-xl mb-4 shadow-sm" role="tablist" aria-orientation="horizontal" onKeyDown={handleKeyDown}>
      {visibleTabs.map((t) => (
        <button key={t.id} id={`${tabIdPrefix}-${t.id}`} data-tab-id={t.id} type="button" role="tab" aria-selected={value === t.id} tabIndex={value === t.id ? 0 : -1} onClick={() => onChange(t.id)} className={cx('px-3 py-1.5 text-sm font-medium rounded-lg transition', value === t.id ? 'bg-brand-50 text-brand-800 ring-1 ring-inset ring-brand-100' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900')}>{t.label}</button>
      ))}
    </div>
  );
}

/* ---------------- date range ---------------- */
export type DateRange = { from: string; to: string };
export function defaultRange(days = 30): DateRange { return { from: todayKey(-(days - 1)), to: todayKey() }; }
export function DateRangeBar({ value, onChange, allowAll, all, onAll, children, fyStartMonth }: { value: DateRange; onChange: (r: DateRange) => void; allowAll?: boolean; all?: boolean; onAll?: (v: boolean) => void; children?: ReactNode; fyStartMonth?: number }) {
  const set = (from: string, to: string) => { onAll?.(false); onChange({ from, to }); };
  const monthStart = () => { const d = new Date(); return todayKey(-(d.getDate() - 1)); };
  const lastMonth = () => { const d = new Date(); const start = new Date(d.getFullYear(), d.getMonth() - 1, 1); const end = new Date(d.getFullYear(), d.getMonth(), 0); const k = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; set(k(start), k(end)); };
  const presets: { label: string; run: () => void }[] = [
    { label: 'Today', run: () => set(todayKey(), todayKey()) },
    { label: 'Yesterday', run: () => set(todayKey(-1), todayKey(-1)) },
    { label: '7 days', run: () => set(todayKey(-6), todayKey()) },
    { label: 'This month', run: () => set(monthStart(), todayKey()) },
    { label: 'Last month', run: lastMonth },
    ...(fyStartMonth ? [
      { label: 'This FY', run: () => { const f = financialYearOf(todayKey(), fyStartMonth); set(f.from, todayKey()); } },
      { label: 'Last FY', run: () => { const f = financialYear(financialYearOf(todayKey(), fyStartMonth).startYear - 1, fyStartMonth); set(f.from, f.to); } },
    ] : []),
  ];
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Input label="From" type="date" value={value.from} max={value.to} disabled={all} onChange={(e) => set(e.target.value, value.to)} className="w-[9.5rem]" />
      <Input label="To" type="date" value={value.to} min={value.from} disabled={all} onChange={(e) => set(value.from, e.target.value)} className="w-[9.5rem]" />
      <div className="flex flex-wrap gap-1 pb-0.5">
        {presets.map((p) => <Button key={p.label} size="sm" variant="outline" onClick={p.run}>{p.label}</Button>)}
        {allowAll && <Button size="sm" variant={all ? 'primary' : 'outline'} onClick={() => onAll?.(!all)}>All dates</Button>}
      </div>
      {children}
    </div>
  );
}
/* Financial years. startMonth 7 = July - June (Uganda). A year is named by both calendar
 * years it spans ("FY 2026/27"), or one year when it starts in January ("FY 2026"). */
const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
export function financialYearOf(dateKey: string, startMonth = 7) {
  const [y, m] = dateKey.split('-').map(Number);
  const startYear = m >= startMonth ? y : y - 1;
  return financialYear(startYear, startMonth);
}
export function financialYear(startYear: number, startMonth = 7) {
  const sm = Math.min(12, Math.max(1, Math.round(startMonth) || 7));
  const endMonth = sm === 1 ? 12 : sm - 1; const endYear = sm === 1 ? startYear : startYear + 1;
  const lastDay = new Date(endYear, endMonth, 0).getDate();
  const label = sm === 1 ? `FY ${startYear}` : `FY ${startYear}/${String(endYear).slice(2)}`;
  return { startYear, label, from: ymd(startYear, sm, 1), to: ymd(endYear, endMonth, lastDay) };
}
/** Smoothly scrolls an element into view if it is off screen (or mostly off screen).
 *  Used after a click whose result appears elsewhere on the page. */
export function revealIfHidden(el: Element | null | undefined, block: ScrollLogicalPosition = 'start') {
  if (!el) return;
  window.requestAnimationFrame(() => {
    const r = el.getBoundingClientRect();
    const h = window.innerHeight || document.documentElement.clientHeight;
    if (r.top < 64 || r.top > h - 140) el.scrollIntoView({ behavior: 'smooth', block });
  });
}
export function inRange(dateKey: string, r: DateRange, all?: boolean) { return all || ((!r.from || dateKey >= r.from) && (!r.to || dateKey <= r.to)); }

/* ---------------- export menu ---------------- */
export function ExportMenu({ baseName, columns, rows, options, label = 'Export', placement = 'anchored' }: { baseName: string; columns: ExportColumn[]; rows: any[]; options?: ExportOptions; label?: string; placement?: 'anchored' | 'responsive-side' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPosition, setMenuPosition] = useState<{ left: number; top: number; width: number; maxHeight: number; placement: 'side-right' | 'side-left' | 'anchored' } | null>(null);
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);
  useLayoutEffect(() => {
    if (!open || placement !== 'responsive-side') {
      setMenuPosition(null);
      return;
    }
    const positionMenu = () => {
      const trigger = ref.current?.querySelector<HTMLButtonElement>(':scope > button');
      const menu = menuRef.current;
      if (!trigger || !menu) return;
      const triggerRect = trigger.getBoundingClientRect();
      const panelRect = ref.current?.closest('.pm-modal-panel')?.getBoundingClientRect();
      const footer = ref.current?.closest('.pm-modal-panel')?.querySelector<HTMLElement>('[data-modal-footer]');
      const gutter = 8;
      const gap = 8;
      const width = Math.min(menu.offsetWidth || 240, Math.max(160, window.innerWidth - gutter * 2));
      const safeBottom = Math.min(window.innerHeight - gutter, (footer?.getBoundingClientRect().top ?? window.innerHeight) - gap);
      const maxHeight = Math.max(80, safeBottom - gutter);
      const height = Math.min(menu.scrollHeight, maxHeight);
      let nextPlacement: 'side-right' | 'side-left' | 'anchored' = 'anchored';
      let left: number;
      if (panelRect && window.innerWidth - panelRect.right >= width + gap + gutter) {
        nextPlacement = 'side-right';
        left = panelRect.right + gap;
      } else if (panelRect && panelRect.left >= width + gap + gutter) {
        nextPlacement = 'side-left';
        left = panelRect.left - width - gap;
      } else {
        const maxLeft = Math.max(gutter, window.innerWidth - width - gutter);
        left = Math.min(Math.max(gutter, triggerRect.right - width), maxLeft);
      }
      const maxTop = Math.max(gutter, safeBottom - height);
      let top: number;
      if (nextPlacement !== 'anchored') {
        top = Math.min(Math.max(gutter, triggerRect.top), maxTop);
      } else {
        const below = triggerRect.bottom + gap;
        const above = triggerRect.top - height - gap;
        top = below + height <= safeBottom ? below : above >= gutter ? above : Math.min(Math.max(gutter, below), maxTop);
      }
      setMenuPosition({ left, top, width, maxHeight, placement: nextPlacement });
    };
    positionMenu();
    const frame = window.requestAnimationFrame(positionMenu);
    const settled = window.setTimeout(positionMenu, 160);
    window.addEventListener('resize', positionMenu);
    window.addEventListener('scroll', positionMenu, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(settled);
      window.removeEventListener('resize', positionMenu);
      window.removeEventListener('scroll', positionMenu, true);
    };
  }, [open, placement]);
  const closeMenu = () => {
    setOpen(false);
    ref.current?.querySelector('button')?.focus();
  };
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('select')) return;
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      closeMenu();
      return;
    }
    if (!(event.target as HTMLElement).matches('[role="menuitem"]')) return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const current = items.indexOf(event.target as HTMLElement);
    const next = navigationIndexForKey(event.key, current, items.length, 'vertical');
    if (next === current || next < 0) return;
    event.preventDefault();
    items[next].focus();
  };
  const { hasPermission } = useAuth();
  const disabled = rows.length === 0;
  const [tplId, setTplId] = useState<string>(() => defaultTemplateId());
  useEffect(() => { if (open) setTplId(defaultTemplateId()); }, [open]);
  const run = async (format: 'csv' | 'excel' | 'pdf' | 'word' | 'print') => {
    closeMenu();
    try { await exportAll(format, baseName, columns, rows, { ...options, templateId: tplId }); toast(format === 'print' ? 'Report opened for printing.' : `${format === 'excel' ? 'Excel' : format.toUpperCase()} file downloaded.`, 'success'); }
    catch (error) { console.error('Export failed:', error); toast('The file could not be created. Please try again.', 'error'); }
  };
  const item = (format: 'csv' | 'excel' | 'pdf' | 'word' | 'print', icon: ReactNode, text: string) => (
    <button type="button" role="menuitem" tabIndex={-1} onClick={() => void run(format)} className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-brand-50 hover:text-brand-800">{icon}{text}</button>
  );
  // Restriction "Download or print reports".
  if (!hasPermission('can_export_reports')) return null;
  return (
    <div className="relative" ref={ref} onKeyDown={handleKeyDown}>
      <Button variant="outline" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} disabled={disabled} title={disabled ? 'Nothing to export' : undefined}><Download size={15} /> {label === 'Export' ? 'Download / print' : label} <ChevronDown size={14} /></Button>
      {open && !disabled && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Export options"
          data-testid="export-menu-popover"
          data-placement={placement === 'responsive-side' ? menuPosition?.placement ?? 'pending' : 'anchored'}
          className={cx(placement === 'responsive-side' ? 'fixed z-[60]' : 'absolute right-0 mt-1 z-30', 'w-60 max-w-[calc(100vw-1rem)] bg-white rounded-xl shadow-pop border border-slate-200 py-1')}
          style={placement === 'responsive-side' ? {
            left: menuPosition?.left ?? 8,
            top: menuPosition?.top ?? 8,
            width: menuPosition?.width ?? 240,
            maxHeight: menuPosition?.maxHeight ?? 'calc(100vh - 1rem)',
            overflowY: 'auto',
            visibility: menuPosition ? 'visible' : 'hidden',
          } : undefined}
        >
          {item('pdf', <FileText size={15} className="text-red-500" />, 'PDF report (print-ready)')}
          {item('print', <Printer size={15} className="text-slate-600" />, 'Print on headed paper')}
          {item('excel', <FileSpreadsheet size={15} className="text-brand-600" />, 'Excel workbook (.xlsx)')}
          {item('word', <FileText size={15} className="text-sky-600" />, 'Word document (.doc)')}
          {item('csv', <FileText size={15} className="text-slate-400" />, 'CSV (plain data)')}
          <div className="border-t border-slate-100 mt-1 px-3 pt-2 pb-1.5">
            <label className="block text-[0.68rem] font-semibold uppercase tracking-wide text-slate-400 mb-1" htmlFor={`${baseName}-tpl`}>Headed paper</label>
            <select id={`${baseName}-tpl`} value={tplId} onChange={(e) => setTplId(e.target.value)} className="w-full text-xs border border-slate-300 rounded-md px-1.5 py-1 bg-white" data-testid="export-template">
              {templateList().map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- toasts ---------------- */
type ToastKind = 'success' | 'error' | 'info' | 'warning';
type ToastItem = { id: number; message: string; kind: ToastKind };
let pushToast: ((t: ToastItem) => void) | null = null;
let toastSeq = 0;
export function toast(message: string, kind: ToastKind = 'info') {
  if (kind === 'success' || kind === 'error') playFeedbackTone(kind);
  if (pushToast) pushToast({ id: ++toastSeq, message, kind });
  else window.alert(message);
}
export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => {
    pushToast = (t) => { setItems((x) => [...x.slice(-3), t]); window.setTimeout(() => setItems((x) => x.filter((i) => i.id !== t.id)), t.kind === 'error' || t.kind === 'warning' ? 9000 : 3500); };
    return () => { pushToast = null; };
  }, []);
  return createPortal(
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm no-print">
      {items.map((t) => (
        <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'} aria-live={t.kind === 'error' ? 'assertive' : 'polite'} className={cx('pm-toast flex items-start gap-2.5 rounded-xl px-4 py-3 shadow-pop text-sm border', t.kind === 'success' ? 'bg-white border-brand-200 text-slate-800' : t.kind === 'error' ? 'bg-red-50 border-red-200 text-red-900' : t.kind === 'warning' ? 'bg-amber-50 border-amber-300 text-amber-900' : 'bg-white border-slate-200 text-slate-800')}>
          {t.kind === 'success' ? <CheckCircle2 size={18} className="text-brand-600 shrink-0" /> : t.kind === 'error' ? <AlertTriangle size={18} className="text-red-600 shrink-0" /> : t.kind === 'warning' ? <AlertTriangle size={18} className="text-amber-600 shrink-0" /> : <Info size={18} className="text-sky-600 shrink-0" />}
          <span className="flex-1">{t.message}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))} className="text-slate-400 hover:text-slate-700"><X size={14} /></button>
        </div>
      ))}
    </div>,
    document.body,
  );
}

/* ---------------- confirm / prompt dialogs ---------------- */
type DialogRequest = { title: string; message?: ReactNode; confirmLabel?: string; danger?: boolean; input?: { label: string; placeholder?: string; required?: boolean; mustEqual?: string; type?: string }; resolve: (v: string | boolean | null) => void };
const DialogContext = createContext<(r: DialogRequest) => void>(() => undefined);
let openDialog: ((r: DialogRequest) => void) | null = null;
export function confirmDialog(opts: Omit<DialogRequest, 'resolve' | 'input'>): Promise<boolean> {
  return new Promise((resolve) => { if (!openDialog) { resolve(window.confirm(String(opts.title))); return; } openDialog({ ...opts, resolve: (v) => resolve(!!v) }); });
}
export function promptDialog(opts: Omit<DialogRequest, 'resolve'> & { input: NonNullable<DialogRequest['input']> }): Promise<string | null> {
  return new Promise((resolve) => { if (!openDialog) { resolve(window.prompt(String(opts.title))); return; } openDialog({ ...opts, resolve: (v) => resolve(typeof v === 'string' ? v : null) }); });
}
export function DialogHost({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<DialogRequest | null>(null);
  const [text, setText] = useState('');
  const show = useCallback((r: DialogRequest) => { setText(''); setReq(r); }, []);
  useEffect(() => { openDialog = show; return () => { openDialog = null; }; }, [show]);
  const close = (v: string | boolean | null) => { req?.resolve(v); setReq(null); };
  const valid = !req?.input || ((!req.input.required || text.trim().length > 0) && (!req.input.mustEqual || text.trim() === req.input.mustEqual));
  return (
    <DialogContext.Provider value={show}>
      {children}
      {req && (
        <Modal open onClose={() => close(req.input ? null : false)} title={req.title} size="sm" footer={<>
          <Button variant="secondary" onClick={() => close(req.input ? null : false)}>Cancel</Button>
          <Button variant={req.danger ? 'danger' : 'primary'} disabled={!valid} onClick={() => close(req.input ? text.trim() : true)}>{req.confirmLabel || 'Confirm'}</Button>
        </>}>
          <form onSubmit={(e) => { e.preventDefault(); if (valid) close(req.input ? text.trim() : true); }} className="space-y-3 text-sm text-slate-700">
            {req.message && <div>{req.message}</div>}
            {req.input && <Input autoFocus label={req.input.label} type={req.input.type || 'text'} placeholder={req.input.placeholder} value={text} onChange={(e) => setText(e.target.value)} />}
          </form>
        </Modal>
      )}
    </DialogContext.Provider>
  );
}
export const useDialog = () => useContext(DialogContext);

