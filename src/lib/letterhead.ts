/*
 * Company headed paper for reports, invoices and statements.
 *
 * Built-in letterheads draw the logo, business name, address, phone, email and TIN.
 * Administrators can also upload their own standard templates (Admin Controls → Reports & letterhead):
 *  - "Header & footer": a banner image printed at the top (and optional footer image at the
 *    bottom) of every page.
 *  - "Full page": a whole A4 letterhead (image or the first page of a PDF) used as the page
 *    background; the report is printed inside the margins.
 * Templates are kept on the main computer (table report_templates) so every device uses them.
 */
import type jsPDF from 'jspdf';
import { localDb } from '@/lib/local-db';
import { reportColour, reportColourHex } from '@/lib/theme';
import { loadPdfjs } from '@/lib/pdfjs';
import { centeredPrintPageCss } from '@/lib/reportLayout';

export type Branding = { name: string; address?: string | null; phone?: string | null; email?: string | null; tin?: string | null; preparedBy?: string | null; logo?: string | null; website?: string | null; watermark?: boolean };
export type TemplateKind = 'builtin' | 'header' | 'page';
export type BuiltinStyle = 'classic' | 'centered' | 'banner' | 'plain';
export interface ReportTemplate {
  id: string; name: string; kind: TemplateKind; style?: BuiltinStyle;
  header_image?: string | null; footer_image?: string | null; page_image?: string | null;
  /** Aspect (height / width) of each image, so it is drawn without stretching. */
  header_ratio?: number | null; footer_ratio?: number | null; page_ratio?: number | null;
  /** Full-page templates: space kept free at the top and bottom of every page (mm). */
  top_mm?: number | null; bottom_mm?: number | null; side_mm?: number | null;
  /** Also print the address / contact line under an uploaded header. */
  show_details?: boolean | null;
  created_at?: string;
}
export const BUILTIN_TEMPLATES: ReportTemplate[] = [
  { id: 'builtin:classic', name: 'Classic letterhead', kind: 'builtin', style: 'classic' },
  { id: 'builtin:centered', name: 'Centred letterhead', kind: 'builtin', style: 'centered' },
  { id: 'builtin:banner', name: 'Colour banner', kind: 'builtin', style: 'banner' },
  { id: 'builtin:plain', name: 'Plain (no letterhead)', kind: 'builtin', style: 'plain' },
];
export const TEMPLATES_EVENT = 'pharmacy-templates-changed';

let branding: Branding = { name: 'Pharmacy' };
let uploaded: ReportTemplate[] = [];
let defaultId = 'builtin:classic';
export type Align = 'left' | 'center' | 'right';
let align: Align | null = null; // Admin Controls → Reports & letterhead: where the letterhead sits (null = the style's own)
let offset = { x: 0, y: 0 };
export function setLetterheadAlign(a: string | null | undefined) { align = a === 'left' || a === 'center' || a === 'right' ? a : null; }
export function setLetterheadOffset(x?: number | null, y?: number | null) {
  const bounded = (value: number | null | undefined, min: number, max: number) => Number.isFinite(Number(value)) ? Math.max(min, Math.min(max, Number(value))) : 0;
  offset = { x: bounded(x, -50, 50), y: bounded(y, -20, 40) };
}
export const letterheadOffset = () => offset;
export const letterheadAlign = () => align;
const alignFor = (style: BuiltinStyle | undefined): Align => align || (style === 'centered' ? 'center' : 'left');
export const documentTitleAlign = (t: ReportTemplate) => align || (t.kind === 'header' ? 'center' : alignFor(t.style));
export function setBranding(b: Partial<Branding>) { branding = { ...branding, ...b, name: b.name || branding.name }; }
export const getBranding = () => branding;
export function setDefaultTemplate(id: string | null | undefined) { defaultId = id || 'builtin:classic'; }
export const defaultTemplateId = () => defaultId;
export const templateList = () => [...BUILTIN_TEMPLATES, ...uploaded];
export function templateById(id?: string | null): ReportTemplate {
  const all = templateList();
  return all.find((t) => t.id === (id || defaultId)) || all.find((t) => t.id === defaultId) || BUILTIN_TEMPLATES[0];
}
export async function loadReportTemplates() {
  const { data } = await localDb.from('report_templates').select('*').order('created_at');
  uploaded = ((data || []) as ReportTemplate[]).filter((t) => t && t.id && (t.kind === 'header' || t.kind === 'page'));
  try { window.dispatchEvent(new Event(TEMPLATES_EVENT)); } catch { /* ignore */ }
  return uploaded;
}

export function logoUrl(): string | null {
  const v = branding.logo || (() => { try { return localStorage.getItem('pm-pharmacy-logo'); } catch { return null; } })();
  return v && /^data:image\/(png|jpe?g)/.test(v) ? v : null;
}
const imgFormat = (d: string) => (/^data:image\/png/.test(d) ? 'PNG' : 'JPEG');
export const contactLine = (b: Branding = branding, sep = '  ·  ') => [b.address, b.phone && `Tel: ${b.phone}`, b.email, b.website, b.tin && `TIN: ${b.tin}`].filter(Boolean).join(sep);

/** Full-page templates are printed on portrait paper. */
export const forcesPortrait = (t: ReportTemplate) => t.kind === 'page' && (t.page_ratio || 1.414) > 1;

/*
 * Draws the letterhead on the current PDF page. Returns where the content may start (top)
 * and must end (bottom), in points. `first` is the first page (larger header for built-ins).
 */
export function decoratePdfPage(doc: jsPDF, t: ReportTemplate, first: boolean): { top: number; bottom: number; side: number } {
  const W = doc.internal.pageSize.getWidth(); const H = doc.internal.pageSize.getHeight(); const M = 36; const mm = 2.8346;
  const dx = offset.x * mm; const dy = offset.y * mm;
  const b = branding; const logo = logoUrl();
  if (t.kind === 'page' && t.page_image) {
    try { doc.addImage(t.page_image, imgFormat(t.page_image), 0, 0, W, H, `page-${t.id}`, 'FAST'); } catch { /* bad image */ }
    return { top: Math.max(20, Number(t.top_mm ?? 45) * mm), bottom: H - Math.max(14, Number(t.bottom_mm ?? 25) * mm), side: Math.max(18, Number(t.side_mm ?? 15) * mm) };
  }
  if (t.kind === 'header') {
    let top = 24 + dy; let bottom = H - 30;
    if (t.header_image) {
      // Full width at its own shape; a tall picture is limited in height and centred.
      const r = t.header_ratio || 0.18; const h = Math.min(130, W * r); const w = h / r;
      const hx = align === 'left' ? 0 : align === 'right' ? W - w : (W - w) / 2;
      try { doc.addImage(t.header_image, imgFormat(t.header_image), hx + dx, dy, w, h, `hdr-${t.id}`, 'FAST'); } catch { /* bad image */ }
      top = h + 10 + dy;
    }
    if (t.show_details) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(95, 107, 99);
      const al = align || 'center';
      const line = contactLine(); if (line) { doc.text(doc.splitTextToSize(line, W - 2 * M)[0], (al === 'left' ? M : al === 'right' ? W - M : W / 2) + dx, top + 4, { align: al }); top += 14; }
    }
    if (t.footer_image) {
      const r = t.footer_ratio || 0.1; const h = Math.min(90, W * r); const w = h / r;
      try { doc.addImage(t.footer_image, imgFormat(t.footer_image), (W - w) / 2, H - h, w, h, `ftr-${t.id}`, 'FAST'); } catch { /* bad image */ }
      bottom = H - h - 20;
    }
    return { top: top + 8, bottom, side: M };
  }
  const style = t.style || 'classic';
  if (style === 'plain') return { top: 40, bottom: H - 34, side: M };
  const c = reportColour();
  const al = alignFor(style);
  if (!first) {
    // Later pages: a slim running header.
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...c);
    doc.text(b.name, (al === 'left' ? M : al === 'right' ? W - M : W / 2) + dx, 26 + dy, { align: al });
    return { top: 44 + dy, bottom: H - 34, side: M };
  }
  const contact = [b.address, [b.phone && `Tel: ${b.phone}`, b.email].filter(Boolean).join('   '), [b.website, b.tin && `TIN: ${b.tin}`].filter(Boolean).join('   ')].filter((x): x is string => !!x);
  // Width of the name and contact lines, so the block can sit left, centre or right.
  const measure = (nameSize: number) => { doc.setFont('helvetica', 'bold'); doc.setFontSize(nameSize); let w = doc.getTextWidth(b.name); doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); for (const l of contact) w = Math.max(w, doc.getTextWidth(l)); return Math.min(w, W - 2 * M - 70); };
  if (style === 'banner') {
    doc.setFillColor(...c); doc.rect(0, dy, W, 78, 'F');
    const tw = measure(17); const lw = logo ? 58 : 0;
    const x0 = (al === 'left' ? M : al === 'right' ? W - M - tw - lw : (W - tw - lw) / 2) + dx;
    const logoX = al === 'right' ? x0 + tw + 8 : x0; const tx = al === 'right' ? x0 + tw : x0 + lw;
    if (logo) { try { doc.setFillColor(255, 255, 255); doc.roundedRect(logoX - 3, 15 + dy, 50, 50, 5, 5, 'F'); doc.addImage(logo, imgFormat(logo), logoX, 18 + dy, 44, 44); } catch { /* bad image */ } }
    const ta = al === 'right' ? 'right' : 'left';
    doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(17); doc.text(b.name, tx, 38 + dy, { align: ta });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
    contact.forEach((l, i) => doc.text(doc.splitTextToSize(l, tw)[0], tx, 52 + i * 10 + dy, { align: ta }));
    return { top: 98 + dy, bottom: H - 34, side: M };
  }
  if (style === 'centered' || al === 'center') {
    // Stacked: logo above the name and details.
    const ax = (al === 'left' ? M : al === 'right' ? W - M : W / 2) + dx;
    let y = 26 + dy;
    if (logo) { try { doc.addImage(logo, imgFormat(logo), (al === 'left' ? M : al === 'right' ? W - M - 44 : W / 2 - 22) + dx, y, 44, 44); y += 52; } catch { /* bad image */ } }
    doc.setTextColor(28, 36, 32); doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.text(b.name, ax, y + 8, { align: al }); y += 20;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(95, 107, 99);
    contact.forEach((l) => { doc.text(doc.splitTextToSize(l, W - 2 * M)[0], ax, y, { align: al }); y += 10; });
    return { top: y + 22, bottom: H - 34, side: M };
  }
  // classic: logo beside the name and details (logo first on the left, last on the right), coloured rule.
  const right = al === 'right';
  let x = M;
  if (logo) { try { doc.addImage(logo, imgFormat(logo), (right ? W - M - 50 : M) + dx, 22 + dy, 50, 50); if (!right) x = M + 62; } catch { /* bad image */ } }
  const tx = (right ? W - M - (logo ? 62 : 0) : x) + dx; const ta = right ? 'right' : 'left';
  doc.setTextColor(28, 36, 32); doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.text(b.name, tx, 38 + dy, { align: ta });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(95, 107, 99);
  contact.forEach((l, i) => doc.text(doc.splitTextToSize(l, W - 2 * M - 70)[0], tx, 51 + i * 10.5 + dy, { align: ta }));
  const headerBottom = Math.max(82 + dy, 51 + contact.length * 10.5 + 4 + dy);
  return { top: headerBottom + 22, bottom: H - 34, side: M };
}

/** Letterhead as HTML (printing invoices, Word documents). */
export function letterheadHtml(t: ReportTemplate = templateById()): string {
  const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const b = branding; const logo = logoUrl(); const c = reportColourHex();
  const al = alignFor(t.style);
  const ta = `text-align:${al}`;
  const positioned = (html: string) => offset.x || offset.y ? `<div style="position:relative;left:${offset.x}mm;top:${offset.y}mm">${html}</div>` : html;
  if (t.kind === 'header' && t.header_image) return positioned(`<div style="margin:-6mm -8mm 6mm;display:flex;justify-content:${al === 'left' ? 'flex-start' : al === 'right' ? 'flex-end' : 'center'}"><img src="${t.header_image}" style="max-width:100%;max-height:46mm;object-fit:contain;display:block" alt=""></div>${t.show_details ? `<div style="${align ? ta : 'text-align:center'};font-size:8.5pt;color:#555;margin-bottom:6mm">${esc(contactLine())}</div>` : ''}`);
  if (t.kind === 'page') return '';
  if (t.style === 'plain') return '';
  const lines = [b.address, [b.phone && `Tel: ${b.phone}`, b.email].filter(Boolean).join(' &nbsp; '), [b.website, b.tin && `TIN: ${b.tin}`].filter(Boolean).join(' &nbsp; ')].filter(Boolean);
  const text = (color: string) => `<div style="${ta}"><div style="font-size:17pt;font-weight:bold">${esc(b.name)}</div>${lines.map((l) => `<div style="font-size:8.5pt;color:${color}">${l}</div>`).join('')}</div>`;
  const row = (inner: string) => `display:flex;gap:5mm;align-items:center;justify-content:${al === 'left' ? 'flex-start' : al === 'right' ? 'flex-end' : 'center'};${al === 'right' ? 'flex-direction:row-reverse;' : ''}${inner}`;
  if (t.style === 'banner') return positioned(`<div style="background:${c};color:#fff;padding:5mm 6mm;margin-bottom:6mm;-webkit-print-color-adjust:exact;print-color-adjust:exact;${row('')}">${logo ? `<img src="${logo}" style="width:16mm;height:16mm;object-fit:contain;background:#fff;border-radius:2mm;padding:1mm" alt="">` : ''}${text('#fff')}</div>`);
  if (t.style === 'centered' || al === 'center') return positioned(`<div style="${ta};padding-bottom:3mm;margin-bottom:6mm">${logo ? `<img src="${logo}" style="width:16mm;height:16mm;object-fit:contain;display:inline-block" alt="">` : ''}${text('#555')}</div>`);
  return positioned(`<div style="${row('padding-bottom:3mm;margin-bottom:6mm;')}">${logo ? `<img src="${logo}" style="width:18mm;height:18mm;object-fit:contain" alt="">` : ''}${text('#555')}</div>`);
}
/** CSS + wrapper so a printed A4 page sits on a full-page template. */
export function pageTemplateCss(t: ReportTemplate = templateById(), landscape = (t.page_ratio || 1.414) < 1): string {
  if (t.kind === 'page' && t.page_image) {
    const width = landscape ? 297 : 210; const height = landscape ? 210 : 297;
    return `@page{size:A4 ${landscape ? 'landscape' : 'portrait'};margin:0}${centeredPrintPageCss()}.pm-page{background:url(${t.page_image}) no-repeat top left/${width}mm ${height}mm;-webkit-print-color-adjust:exact;print-color-adjust:exact;min-height:${height}mm;box-sizing:border-box;padding:${Number(t.top_mm ?? 45)}mm ${Number(t.side_mm ?? 15)}mm ${Number(t.bottom_mm ?? 25)}mm}`;
  }
  if (t.kind === 'header' && t.footer_image) return `@page{size:A4;margin:10mm 12mm}${centeredPrintPageCss()}.pm-page{padding-bottom:30mm}.pm-footer-img{position:fixed;left:0;right:0;bottom:0}.pm-footer-img img{width:100%;max-height:32mm;object-fit:contain;display:block}`;
  return `@page{size:A4;margin:12mm}${centeredPrintPageCss()}`;
}
export const footerHtml = (t: ReportTemplate = templateById()) => (t.kind === 'header' && t.footer_image ? `<div class="pm-footer-img"><img src="${t.footer_image}" alt=""></div>` : '');

/* ---------------- uploading templates ---------------- */
async function readDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(r.error); r.readAsDataURL(file); });
}
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('This picture could not be read. Use PNG, JPG or PDF.')); i.src = src; });
}
/* Shrinks to at most maxW pixels wide and stores as JPEG (PNG kept when it has transparency and is small). */
async function normalise(src: string, maxW: number): Promise<{ dataUrl: string; ratio: number }> {
  const img = await loadImage(src);
  const scale = Math.min(1, maxW / img.naturalWidth);
  const w = Math.max(1, Math.round(img.naturalWidth * scale)); const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.86), ratio: h / w };
}
/** Reads a template file: PNG / JPG picture, or the first page of a PDF. */
export async function readTemplateFile(file: File, use: 'header' | 'footer' | 'page'): Promise<{ dataUrl: string; ratio: number }> {
  if (file.size > 15 * 1024 * 1024) throw new Error('This file is too big (max 15 MB).');
  const maxW = use === 'page' ? 1400 : 1600;
  if (/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name)) {
    const { getDocument } = await loadPdfjs();
    const pdf = await getDocument({ data: await file.arrayBuffer() }).promise;
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: maxW / base.width });
    const canvas = document.createElement('canvas'); canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.86), ratio: canvas.height / canvas.width };
  }
  if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) throw new Error('Use a PNG, JPG or PDF file.');
  return normalise(await readDataUrl(file), maxW);
}
/** Logo for the letterhead: square-ish, small. */
export async function readLogoFile(file: File): Promise<string> {
  if (!/^image\//i.test(file.type)) throw new Error('Use a PNG or JPG picture.');
  const img = await loadImage(await readDataUrl(file));
  const scale = Math.min(1, 400 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale); const h = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/png');
}
