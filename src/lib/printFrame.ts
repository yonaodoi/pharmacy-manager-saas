/*
 * Printing and previewing documents (receipts, A4 invoices, delivery notes, reports) INSIDE the
 * app. Older versions opened a separate pop-up window that printed itself; in the installed app
 * that window could stay hidden behind the main window with its print dialog open, which left the
 * whole system frozen. Now the document is shown in a preview over the app, and printing uses a
 * hidden frame in the same window, so the print dialog always appears on top and the app carries
 * on as soon as it is closed.
 */
export const PREVIEW_EVENT = 'pharmacy-doc-preview';
export type PreviewRequest = { title: string; html: string; paper?: 'a4' | 'receipt' | 'landscape' };

/** Our generated pages carry an old "print on open" script: never run it. */
export const stripScripts = (html: string) => html.replace(/<script[\s\S]*?<\/script>/gi, '');

/** Shows the document in the in-app preview (Print / Save as PDF from there). */
export function previewDocument(req: PreviewRequest) {
  window.dispatchEvent(new CustomEvent<PreviewRequest>(PREVIEW_EVENT, { detail: { ...req, html: stripScripts(req.html) } }));
}

/** Prints straight away through a hidden frame (no pop-up window). */
export function printHtml(html: string) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  let done = false;
  const cleanup = () => { if (done) return; done = true; window.setTimeout(() => frame.remove(), 500); };
  frame.onload = () => {
    const w = frame.contentWindow;
    if (!w) { cleanup(); return; }
    w.addEventListener('afterprint', cleanup);
    window.setTimeout(() => { try { w.focus(); w.print(); } catch { /* ignore */ } cleanup(); }, 150);
  };
  frame.srcdoc = stripScripts(html);
  window.setTimeout(cleanup, 10 * 60 * 1000);
}
