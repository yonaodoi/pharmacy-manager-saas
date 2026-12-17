 
import { previewDocument } from '@/lib/printFrame';
import jsPDF, { GState } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { reportColour, reportColourHex, reportTint, reportTintRgb } from '@/lib/theme';
import { reportColumnWidths, reportLandscape, reportSummaryRowSizes, reportTableDensity, reportTableFitCss, uploadedTemplateLandscape } from '@/lib/reportLayout';
import { formatDisplayDate } from '@/lib/displayPreferences';
import { documentQrDataUrl } from '@/lib/documentQr';

export type ColumnType = 'text' | 'money' | 'number' | 'date' | 'datetime';
export interface ExportColumn {
  key: string;
  label: string;
  /** How the value is shown in PDF/Word/CSV. */
  format?: (value: any, row: any) => string;
  /** Raw value used for Excel cells and totals (defaults to row[key]). */
  value?: (row: any) => any;
  type?: ColumnType;
  /** Visual alignment for generated report tables (defaults numeric fields to right). */
  align?: 'left' | 'right' | 'center';
  /** Add this column to the totals row. */
  total?: boolean;
}
export interface ExportOptions {
  title?: string;
  subtitle?: string;
  summary?: { label: string; value: string }[];
  sheetName?: string;
  /** Additional tables appended after the main one (e.g. breakdowns). */
  sections?: { title: string; columns: ExportColumn[]; rows: any[] }[];
  landscape?: boolean;
  /** Letterhead / report template to print on (default: Admin Controls → Reports & letterhead). */
  templateId?: string | null;
}

import { setBranding, getBranding, templateById, decoratePdfPage, letterheadHtml, contactLine, pageTemplateCss, footerHtml, documentTitleAlign, type Branding } from '@/lib/letterhead';
export function setReportBranding(b: Partial<Branding>) { setBranding(b); }

const money = (n: any) => Math.round(Number(n) || 0).toLocaleString('en-UG');
function rawValue(c: ExportColumn, r: any) { return c.value ? c.value(r) : r[c.key]; }
function shown(c: ExportColumn, r: any): string {
  const v = rawValue(c, r);
  if (c.format) return c.format(r[c.key], r) ?? '';
  if (v === null || v === undefined || v === '') return '';
  if (c.type === 'money') return money(v);
  if (c.type === 'number') return Number(v).toLocaleString('en-UG', { maximumFractionDigits: 2 });
  if (c.type === 'date') { const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? `${v}T00:00:00` : v); return Number.isNaN(d.getTime()) ? String(v) : formatDisplayDate(d); }
  if (c.type === 'datetime') { const d = new Date(v); return Number.isNaN(d.getTime()) ? String(v) : `${formatDisplayDate(d)} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`; }
  return String(v);
}
const isNumeric = (c: ExportColumn) => c.type === 'money' || c.type === 'number';
const columnAlign = (c: ExportColumn): 'left' | 'right' | 'center' => c.align || (isNumeric(c) ? 'right' : 'left');
function totals(columns: ExportColumn[], rows: any[]) {
  if (!columns.some((c) => c.total)) return null;
  return columns.map((c, i) => {
    if (c.total) { const sum = rows.reduce((s, r) => s + (Number(rawValue(c, r)) || 0), 0); return c.type === 'money' ? money(sum) : sum.toLocaleString('en-UG', { maximumFractionDigits: 2 }); }
    return i === 0 ? 'TOTAL' : '';
  });
}
function sectionMerges(columns: ExportColumn[], rows: any[]) {
  const column = columns.findIndex((item) => item.key === 'section');
  const starts = new Map<number, number>();
  const merges: { start: number; end: number }[] = [];
  if (column < 0) return { column, starts, merges };
  for (let index = 0; index < rows.length;) {
    let end = index + 1;
    while (end < rows.length && rows[end].section === rows[index].section) end++;
    starts.set(index, end - index);
    if (end - index > 1) merges.push({ start: index, end: end - 1 });
    index = end;
  }
  return { column, starts, merges };
}
const printedLine = () => { const b = getBranding(); return `Printed by ${b.preparedBy || 'staff'} on ${stampText()}`; };
const stampText = () => { const d = new Date(); return `${formatDisplayDate(d)} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`; };
const fileStamp = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function exportCSV(filename: string, columns: ExportColumn[], rows: any[]) {
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [columns.map((c) => esc(c.label)).join(',')];
  const section = sectionMerges(columns, rows);
  for (const [index, r] of rows.entries()) lines.push(columns.map((c, ci) => esc(ci === section.column && index > 0 && rows[index - 1].section === r.section ? '' : isNumeric(c) ? (rawValue(c, r) ?? '') : shown(c, r))).join(','));
  downloadBlob(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' }), filename.endsWith('.csv') ? filename : `${filename}.csv`);
}

function sheetFor(columns: ExportColumn[], rows: any[], header: string[][]) {
  const aoa: any[][] = [...header, columns.map((c) => c.label)];
  const headerRow = aoa.length - 1;
  const section = sectionMerges(columns, rows);
  for (const [index, r] of rows.entries()) aoa.push(columns.map((c, ci) => {
    if (ci === section.column && index > 0 && rows[index - 1].section === r.section) return '';
    const v = rawValue(c, r);
    if (isNumeric(c)) { const n = Number(v); return v === null || v === undefined || v === '' || Number.isNaN(n) ? '' : n; }
    return shown(c, r);
  }));
  const tot = totals(columns, rows);
  if (tot) aoa.push(columns.map((c, i) => (c.total ? rows.reduce((s, r) => s + (Number(rawValue(c, r)) || 0), 0) : i === 0 ? 'TOTAL' : '')));
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  if (section.merges.length) {
    (ws as any)['!merges'] = section.merges.map(({ start, end }) => ({
      s: { r: headerRow + 1 + start, c: section.column },
      e: { r: headerRow + 1 + end, c: section.column },
    }));
  }
  columns.forEach((c, ci) => {
    if (!isNumeric(c)) return;
    for (let ri = headerRow + 1; ri < aoa.length; ri++) { const cell = ws[XLSX.utils.encode_cell({ r: ri, c: ci })]; if (cell && typeof cell.v === 'number') cell.z = c.type === 'money' ? '#,##0' : '#,##0.##'; }
  });
  (ws as any)['!cols'] = columns.map((c) => ({ wch: Math.min(48, Math.max(c.label.length + 2, ...rows.slice(0, 200).map((r) => String(shown(c, r)).length + 1), 10)) }));
  (ws as any)['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: headerRow, c: 0 }, e: { r: Math.max(headerRow, aoa.length - 1), c: columns.length - 1 } }) };
  return ws;
}
export function exportExcel(filename: string, columns: ExportColumn[], rows: any[], sheetName = 'Report', options?: ExportOptions) {
  const branding = getBranding(); const contact = contactLine(branding, '  |  ');
  const header: string[][] = options?.title ? [[branding.name], ...(contact ? [[contact]] : []), [options.title], ...(options.subtitle ? [[options.subtitle]] : []), ...(options.summary || []).map((s) => [s.label, s.value]), [printedLine()], []] : [];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheetFor(columns, rows, header), sheetName.slice(0, 30));
  for (const s of options?.sections || []) XLSX.utils.book_append_sheet(wb, sheetFor(s.columns, s.rows, [[s.title], []]), s.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 30));
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  downloadBlob(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

export function exportPDF(title: string, filename: string, columns: ExportColumn[], rows: any[], options?: ExportOptions) {
  const tpl = templateById(options?.templateId);
  const templateLandscape = tpl.kind === 'page' ? uploadedTemplateLandscape(tpl.page_ratio) : null;
  const landscape = reportLandscape(columns.length, (options?.sections || []).map((section) => section.columns.length), templateLandscape, options?.landscape);
  const doc = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth(); const H = doc.internal.pageSize.getHeight();
  const branding = getBranding();
  const qrData = documentQrDataUrl(branding, 'Report', title);
  const titleAlign = documentTitleAlign(tpl);
  // Letterhead on every page; the first page gets the full one.
  const decorated = new Set<number>();
  let area = { top: 40, bottom: H - 34, side: 36 };
  const decorate = (first: boolean) => { const n = doc.getCurrentPageInfo().pageNumber; if (decorated.has(n)) return; decorated.add(n); const a = decoratePdfPage(doc, tpl, first); if (!first) area = { ...area, top: Math.max(area.top, a.top) }; return a; };
  const firstArea = decorate(true)!;
  const later = (() => { if (tpl.kind !== 'builtin') return firstArea; return { ...firstArea, top: 44 }; })();
  area = { top: later.top, bottom: firstArea.bottom, side: firstArea.side };
  const M = firstArea.side;
  let y = firstArea.top;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(120);
  doc.text(printedLine(), W - M, y - 6, { align: 'right' });
  y += 6;
  doc.setTextColor(...reportColour()); doc.setFont('helvetica', 'bold'); doc.setFontSize(16);
  const titleLines = doc.splitTextToSize(title, W - 2 * M - 8);
  doc.text(titleLines, titleAlign === 'left' ? M : titleAlign === 'right' ? W - M : W / 2, y, { align: titleAlign });
  y += Math.max(1, titleLines.length) * 20;
  if (options?.subtitle) { doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(95, 107, 99); doc.text(doc.splitTextToSize(options.subtitle, W - 2 * M), M, y); y += 16; }
  const summary = options?.summary || [];
  if (summary.length) {
    const gap = 9; const cardHeight = 42; const rowGap = 9; let offset = 0;
    const rowSizes = reportSummaryRowSizes(summary.length, landscape ? 4 : 3);
    for (const [row, size] of rowSizes.entries()) {
      const bw = (W - 2 * M - (size - 1) * gap) / size;
      summary.slice(offset, offset + size).forEach((s, col) => {
        const bx = M + col * (bw + gap); const by = y + 5 + row * (cardHeight + rowGap);
        doc.setFillColor(...reportTintRgb().light); doc.setDrawColor(...reportTintRgb().mid); doc.roundedRect(bx, by, bw, cardHeight, 4, 4, 'FD');
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(95, 107, 99);
        doc.text(doc.splitTextToSize(s.label.toUpperCase(), bw - 16).slice(0, 2), bx + 8, by + 13);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(28, 36, 32);
        doc.text(doc.splitTextToSize(String(s.value), bw - 16).slice(0, 2), bx + 8, by + 31);
      });
      offset += size;
    }
    y += 5 + rowSizes.length * (cardHeight + rowGap) + 7;
  }
  const table = (cols: ExportColumn[], data: any[], startY: number) => {
    const tot = totals(cols, data);
    const section = sectionMerges(cols, data);
    const density = reportTableDensity(cols.length);
    const columnWidths = reportColumnWidths(cols.map((column) => ({ label: column.label, numeric: columnAlign(column) === 'right' })), cols.map((column) => data.slice(0, 100).reduce((max, row) => Math.max(max, shown(column, row).length), 0)));
    const fontSize = density === 'tight' ? 8 : density === 'compact' ? 8 : 8.5;
    const padding = density === 'regular' ? { top: 6, right: 6, bottom: 6, left: 6 } : 3;
    autoTable(doc, {
      head: [cols.map((c) => c.label)], body: data.length ? data.map((r, ri) => cols.map((c, ci) => {
        const content = ci === section.column && ri > 0 && data[ri - 1].section === r.section ? '' : shown(c, r);
        const rowSpan = ci === section.column ? section.starts.get(ri) : undefined;
        return rowSpan && rowSpan > 1 ? { content, rowSpan } : content;
      })) : [[{ content: 'No records for this selection', colSpan: cols.length, styles: { halign: 'center', textColor: 130 } }]],
      foot: tot && data.length ? [tot] : undefined, startY, tableWidth: W - 2 * M, margin: { left: M, right: M, top: area.top, bottom: H - area.bottom + 6 },
      willDrawPage: () => { decorate(false); },
      styles: { fontSize, cellPadding: padding, overflow: 'linebreak', lineColor: [228, 234, 228], lineWidth: 0.45, textColor: [33, 41, 36], valign: 'middle' },
      headStyles: { fillColor: reportColour(), textColor: 255, fontStyle: 'bold', cellPadding: density === 'regular' ? { top: 8, right: 6, bottom: 8, left: 6 } : 3 }, footStyles: { fillColor: reportTintRgb().mid, textColor: [28, 36, 32], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [249, 251, 248] },
      rowPageBreak: 'avoid',
      columnStyles: Object.fromEntries(cols.map((c, i) => [i, { halign: columnAlign(c), cellWidth: (W - 2 * M) * columnWidths[i] / 100 }])),
      didParseCell: (d) => { d.cell.styles.halign = columnAlign(cols[d.column.index]); },
    });
    return (doc as any).lastAutoTable?.finalY || startY;
  };
  y = table(columns, rows, y + 4);
  for (const s of options?.sections || []) {
    if (y > area.bottom - 90) { doc.addPage(); decorate(false); y = area.top + 8; } else y += 26;
    doc.setTextColor(...reportColour()); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text(s.title, M, y);
    y = table(s.columns, s.rows, y + 10);
  }
  if (y > area.bottom - 80) { doc.addPage(); decorate(false); y = area.top + 8; }
  const pages = doc.getNumberOfPages();
  const watermarkLogo = branding.watermark !== false && typeof branding.logo === 'string' && /^data:image\/(?:png|jpeg);base64,/i.test(branding.logo) ? branding.logo : null;
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    if (watermarkLogo) {
      const size = 198;
      doc.setGState(new GState({ opacity: 0.045 }));
      doc.addImage(watermarkLogo, watermarkLogo.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG', (W - size) / 2, (H - size) / 2, size, size);
      doc.setGState(new GState({ opacity: 1 }));
    }
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(140);
    const fy = Math.min(H - 18, area.bottom + 14);
    doc.text(`${branding.name} - ${title}`, M, fy); doc.text(printedLine(), W / 2, fy, { align: 'center' }); doc.text(`Page ${p} of ${pages}`, W - M, fy, { align: 'right' });
  }
  doc.setPage(pages);
  doc.addImage(qrData, 'PNG', W - M - 68, y + 4, 60, 60);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(100);
  doc.text('Scan for company details', W - M - 38, y + 67, { align: 'center', maxWidth: 76 });
  doc.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
}

const escapeHtml = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function htmlTable(cols: ExportColumn[], data: any[]) {
  const tot = totals(cols, data);
  const section = sectionMerges(cols, data);
  const widths = reportColumnWidths(cols.map((column) => ({ label: column.label, numeric: columnAlign(column) === 'right' })), cols.map((column) => data.slice(0, 100).reduce((max, row) => Math.max(max, shown(column, row).length), 0)));
  const colgroup = `<colgroup>${widths.map((width) => `<col style="width:${width}%">`).join('')}</colgroup>`;
  const alignClass = (column: ExportColumn) => columnAlign(column) === 'right' ? ' class="n"' : columnAlign(column) === 'center' ? ' class="c"' : '';
  const density = reportTableDensity(cols.length);
  return `<table class="data${density === 'regular' ? '' : ` ${density}`}">${colgroup}<thead><tr>${cols.map((c) => `<th${alignClass(c)}>${escapeHtml(c.label)}</th>`).join('')}</tr></thead><tbody>${data.length ? data.map((r, ri) => `<tr>${cols.map((c, ci) => {
    if (ci === section.column && ri > 0 && data[ri - 1].section === r.section) return '';
    const rowSpan = ci === section.column ? section.starts.get(ri) : undefined;
    return `<td${rowSpan && rowSpan > 1 ? ` rowspan="${rowSpan}"` : ''}${alignClass(c)}>${escapeHtml(shown(c, r))}</td>`;
  }).join('')}</tr>`).join('') : `<tr><td colspan="${cols.length}">No records</td></tr>`}</tbody>${tot && data.length ? `<tfoot><tr>${tot.map((t, i) => `<td${alignClass(cols[i])}>${escapeHtml(t)}</td>`).join('')}</tr></tfoot>` : ''}</table>`;
}
function reportHtml(title: string, columns: ExportColumn[], rows: any[], options: ExportOptions | undefined, forPrint: boolean) {
  const branding = getBranding(); const tpl = templateById(options?.templateId);
  const qr = documentQrDataUrl(branding, 'Report', title);
  const titleAlign = documentTitleAlign(tpl);
  const templateLandscape = tpl.kind === 'page' ? uploadedTemplateLandscape(tpl.page_ratio) : null;
  const landscape = reportLandscape(columns.length, (options?.sections || []).map((section) => section.columns.length), templateLandscape, options?.landscape);
  const head = (forPrint ? letterheadHtml(tpl) : letterheadHtml(tpl.kind === 'page' ? templateById('builtin:classic') : tpl)) || (tpl.kind === 'page' && forPrint ? '' : `<div class="brand">${escapeHtml(branding.name)}</div><div class="contact">${escapeHtml(contactLine(branding))}</div>`);
  const summaryItems = options?.summary || [];
  const summaryRows: { label: string; value: string }[][] = [];
  let summaryOffset = 0;
  for (const size of reportSummaryRowSizes(summaryItems.length)) {
    summaryRows.push(summaryItems.slice(summaryOffset, summaryOffset + size));
    summaryOffset += size;
  }
  const summary = summaryRows.length ? `<table class="summary" role="presentation"><colgroup>${Array.from({ length: 6 }, () => '<col style="width:16.6666667%">').join('')}</colgroup><tbody>${summaryRows.map((row) => `<tr>${row.map((s) => `<td colspan="${6 / row.length}"><div class="l">${escapeHtml(s.label)}</div><div class="v">${escapeHtml(s.value)}</div></td>`).join('')}</tr>`).join('')}</tbody></table>` : '';
  const brandHex = reportColourHex(); const tint = reportTint();
  const watermark = branding.watermark !== false && typeof branding.logo === 'string' && /^data:image\/(?:png|jpeg);base64,/i.test(branding.logo)
    ? `.pm-page:before{content:"";position:fixed;z-index:0;pointer-events:none;left:50%;top:50%;width:70mm;height:70mm;transform:translate(-50%,-50%);opacity:.045;background:center/contain no-repeat url(${branding.logo})}.pm-page>*{position:relative;z-index:1}`
    : '';
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    ${pageTemplateCss(tpl, landscape)}@page{size:A4 ${landscape ? 'landscape' : 'portrait'}}
    *{box-sizing:border-box} body{font-family:Calibri,Arial,sans-serif;color:#1c2420;font-size:10pt;line-height:1.4;margin:${forPrint ? '0' : '28pt'}} thead{display:table-header-group} tr{break-inside:avoid;page-break-inside:avoid}
    .pm-page{max-width:100%;margin:0 auto}.brand{font-size:18pt;font-weight:bold;letter-spacing:.1pt}.contact{color:#5f6b63;font-size:9pt;line-height:1.5;margin-top:2pt}
    h1{color:${brandHex};font-size:19pt;line-height:1.2;text-align:${titleAlign};margin:16pt 0 5pt;border-top:2.5pt solid ${brandHex};padding-top:10pt} h2{color:${brandHex};font-size:13pt;line-height:1.25;margin:22pt 0 8pt;padding-bottom:4pt;border-bottom:1pt solid ${tint.mid};page-break-after:avoid}
    .meta{color:#5f6b63;font-size:9pt;margin:0 0 14pt}.summary{width:calc(100% - 16pt);border-collapse:separate;border-spacing:8pt 7pt;margin:0 0 12pt;table-layout:fixed}.summary td{border:1pt solid #dee8d8;border-radius:5pt;background:${tint.light};padding:9pt 11pt;vertical-align:top}
    .summary .l{font-size:8pt;color:#5f6b63;text-transform:uppercase;letter-spacing:.5pt;margin-bottom:3pt}.summary .v{font-weight:bold;font-size:13pt;line-height:1.25;color:#1c2420}
    table.data{border-collapse:collapse;margin:0 0 14pt} table.data th{background:${brandHex};color:#fff;text-align:left;font-weight:bold} table.data th,table.data td{border:1px solid #dfe7df;padding:7pt 8pt;font-size:9.5pt;line-height:1.35;vertical-align:middle}
    table.data.compact th,table.data.compact td{padding:4pt 5pt;font-size:8pt;line-height:1.25} table.data.tight th,table.data.tight td{padding:3pt 2pt;font-size:8pt;line-height:1.2}
    table.data tr:nth-child(even) td{background:#f7f9f6} table.data tfoot td{font-weight:bold;background:${tint.mid};border-top:1.5pt solid ${brandHex}} .n{text-align:right} .c{text-align:center}
    .printed{color:#5f6b63;font-size:8.5pt;text-align:right;margin-top:10pt;border-top:1px solid #dfe7df;padding-top:7pt}.doc-qr{display:flex;justify-content:flex-end;align-items:center;gap:3mm;margin-top:6mm;page-break-inside:avoid;break-inside:avoid;color:#5f6b63;font-size:7.5pt}.doc-qr img{width:26mm;height:26mm;object-fit:contain}
    ${watermark}
    @media screen{body{background:#f3f5f2;padding:20pt}.pm-page{background:#fff;max-width:900px;padding:28pt 34pt;box-shadow:0 2pt 14pt #18231818;border:1pt solid #e4e9e3;border-radius:8pt}}
    ${reportTableFitCss()}
    @media print{body{print-color-adjust:exact;-webkit-print-color-adjust:exact}.pm-page{margin-left:auto;margin-right:auto}.summary td,.summary .v,table.data th,table.data tr:nth-child(even) td,table.data tfoot td{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
    </style></head><body><main class="pm-page">${head}
    <h1>${escapeHtml(title)}</h1><div class="meta">${options?.subtitle ? escapeHtml(options.subtitle) + '<br>' : ''}${escapeHtml(printedLine())}</div>
    ${summary}${htmlTable(columns, rows)}${(options?.sections || []).map((s) => `<h2>${escapeHtml(s.title)}</h2>${htmlTable(s.columns, s.rows)}`).join('')}<div class="doc-qr"><span>Scan for pharmacy and document details</span><img src="${qr}" alt="QR code with pharmacy and document details"></div><div class="printed">${escapeHtml(printedLine())} · Signature ____________________</div></main>${footerHtml(tpl)}${forPrint ? `<script>window.onload=function(){setTimeout(function(){window.print()},300)}<${'/'}script>` : ''}</body></html>`;
  return html;
}
export function exportWord(title: string, filename: string, columns: ExportColumn[], rows: any[], options?: ExportOptions) {
  const html = reportHtml(title, columns, rows, options, false);
  downloadBlob(new Blob(['﻿', html], { type: 'application/msword;charset=utf-8' }), filename.endsWith('.doc') ? filename : `${filename}.doc`);
}

/** Prints the report on the headed paper (opens the print window). */
export function printReport(title: string, columns: ExportColumn[], rows: any[], options?: ExportOptions) {
  const tpl = templateById(options?.templateId);
  const templateLandscape = tpl.kind === 'page' ? uploadedTemplateLandscape(tpl.page_ratio) : null;
  const landscape = reportLandscape(columns.length, (options?.sections || []).map((section) => section.columns.length), templateLandscape, options?.landscape);
  previewDocument({ title, html: reportHtml(title, columns, rows, options, true), paper: landscape ? 'landscape' : 'a4' });
}
export async function exportAll(format: 'csv' | 'excel' | 'pdf' | 'word' | 'print', baseName: string, columns: ExportColumn[], rows: any[], options?: ExportOptions) {
  const name = `${baseName}-${fileStamp()}`;
  if (format === 'print') { printReport(options?.title || baseName, columns, rows, options); return; }
  if (format === 'csv') exportCSV(name, columns, rows);
  else if (format === 'excel') exportExcel(name, columns, rows, options?.sheetName || 'Report', { ...options, title: options?.title || baseName });
  else if (format === 'word') exportWord(options?.title || baseName, name, columns, rows, options);
  else exportPDF(options?.title || baseName, name, columns, rows, options);
}
