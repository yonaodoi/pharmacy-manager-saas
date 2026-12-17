import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { Button } from '@/components/ui';
import { PREVIEW_EVENT, type PreviewRequest } from '@/lib/printFrame';

/* One preview window for every printable document. Mounted once in the app. */
export function DocPreviewHost() {
  const [doc, setDoc] = useState<PreviewRequest | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => { const h = (e: Event) => setDoc((e as CustomEvent<PreviewRequest>).detail); window.addEventListener(PREVIEW_EVENT, h); return () => window.removeEventListener(PREVIEW_EVENT, h); }, []);
  useEffect(() => {
    if (!doc) return;
    // Esc closes only the preview, not the window under it.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setDoc(null); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [doc]);
  if (!doc) return null;
  // Print the previewed page, then give the keyboard back to the app.
  const print = () => { const w = frame.current?.contentWindow; if (w) { w.focus(); w.print(); } window.setTimeout(() => { window.focus(); (document.querySelector('[data-testid="doc-preview"] button') as HTMLElement | null)?.focus(); }, 0); };
  // Esc also works while the page inside the preview has the keyboard.
  const onFrameLoad = () => { try { frame.current?.contentWindow?.addEventListener('keydown', (e) => { if (e.key === 'Escape') setDoc(null); }); } catch { /* ignore */ } };
  const width = doc.paper === 'receipt' ? 'max-w-sm' : doc.paper === 'landscape' ? 'max-w-6xl' : 'max-w-4xl';
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-start justify-center p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={doc.title} data-testid="doc-preview">
      <div className="absolute inset-0 bg-slate-900/60" onClick={() => setDoc(null)} />
      <div className={`relative w-full ${width} bg-white rounded-2xl shadow-2xl flex flex-col max-h-[calc(100vh-1.5rem)] sm:max-h-[calc(100vh-3rem)]`}>
        <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-100">
          <div className="font-semibold text-slate-900 truncate flex-1">{doc.title}</div>
          <Button size="sm" onClick={print}><Printer size={15} /> Print / Save PDF</Button>
          <button type="button" onClick={() => setDoc(null)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Close preview"><X size={18} /></button>
        </div>
        <div className="flex-1 overflow-hidden bg-slate-100 p-2 sm:p-4">
          <iframe ref={frame} onLoad={onFrameLoad} title={doc.title} srcDoc={doc.html} className="w-full h-[75vh] bg-white rounded-lg shadow" />
        </div>
      </div>
    </div>,
    document.body,
  );
}
