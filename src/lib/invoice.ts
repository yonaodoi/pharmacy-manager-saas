/*
 * A4 tax invoice and delivery note for a sale, printed on the company headed paper
 * (Admin Controls → Reports & letterhead). Used mostly in Wholesale, available in Retail too.
 */
import { previewDocument, printHtml } from '@/lib/printFrame';
import type { ReceiptData } from '@/components/POS';
import { formatMoney, formatNumber, formatDate, PAYMENT_LABELS } from '@/lib/local-db';
import { letterheadHtml, pageTemplateCss, footerHtml, templateById, getBranding, documentTitleAlign } from '@/lib/letterhead';
import { documentQrDataUrl } from '@/lib/documentQr';
import { reportColourHex } from '@/lib/theme';
import { getMode } from '@/lib/mode';
import { normalizePrintItemsPerPage, splitPrintItems } from '@/lib/invoiceLayout';
import { DEFAULT_RECEIPT_NOTICE } from '@/lib/types';

const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function addDays(iso: string, n: number) { const d = new Date(iso); d.setDate(d.getDate() + n); return d.toISOString(); }

export type DocKind = 'invoice' | 'delivery' | 'receipt';
export type InvoiceLayout = 'standard' | 'compact';
export function invoiceHtml(d: ReceiptData, s: any, kind: DocKind = 'invoice', layout: InvoiceLayout = 'standard'): string {
  const tpl = templateById(s?.report_template_id);
  const c = reportColourHex(); const b = getBranding();
  const cust = d.customerInfo || {};
  const terms = Number(cust.credit_days ?? s?.invoice_terms_days ?? 30) || 0;
  const taxed = Number(d.tax) > 0;
  const receiptNotice = s?.receipt_notice === undefined ? DEFAULT_RECEIPT_NOTICE : s.receipt_notice || '';
  const itemsPerPage = normalizePrintItemsPerPage(s?.a4_receipt_items_per_page);
  const isProforma = kind === 'invoice' && d.status === 'proforma';
  const title = kind === 'delivery' ? 'DELIVERY NOTE' : kind === 'receipt' ? 'CASH RECEIPT' : isProforma ? 'PROFORMA INVOICE' : taxed || b.tin ? 'TAX INVOICE' : 'INVOICE';
  const qr = documentQrDataUrl(b, kind === 'delivery' ? 'Delivery note' : kind === 'receipt' ? 'Cash receipt' : isProforma ? 'Proforma invoice' : 'Invoice', d.ref, d.items.map((it) => ({ name: it.name, quantity: it.qty, unit: it.unit })));
  const titleAlign = documentTitleAlign(tpl);
  const watermark = s?.report_watermark !== false && typeof b.logo === 'string' && /^data:image\/(?:png|jpeg);base64,/i.test(b.logo);
  const paid = d.payments.reduce((t, p) => t + Number(p.amount || 0), 0) - Number(d.change || 0);
  const billTo = [cust.name || d.customer || 'Cash customer', cust.contact_person && `Attn: ${cust.contact_person}`, cust.address, cust.phone && `Tel: ${cust.phone}`, cust.email, cust.tin && `TIN: ${cust.tin}`, cust.licence_no && `Licence: ${cust.licence_no}`].filter(Boolean) as string[];
  const meta: [string, string][] = [[kind === 'delivery' ? 'Delivery no.' : kind === 'receipt' ? 'Receipt no.' : isProforma ? 'Proforma no.' : 'Invoice no.', d.ref], ['Date', formatDate(d.date)]];
  if (kind === 'invoice' && !isProforma && Number(d.balance) > 0) meta.push(['Due date', formatDate(addDays(d.date, terms)) || '-']);
  if (kind === 'invoice' && !isProforma && Number(d.balance) > 0) meta.push(['Terms', terms ? `${terms} days` : 'On receipt']);
  if (d.servedBy) meta.push([kind === 'delivery' ? 'Issued by' : 'Sales person', d.servedBy]);
  if (b.tin && kind === 'invoice') meta.push(['Our TIN', b.tin]);
  const renderRows = (items: ReceiptData['items'], startIndex = 0) => items.map((it, i) => kind === 'delivery'
    ? `<tr><td>${startIndex + i + 1}</td><td>${esc(it.name)}</td><td>${esc(it.batches || '-')}</td><td class="n">${formatNumber(it.qty)}</td><td>${esc(it.unit)}</td><td></td></tr>`
    : `<tr><td>${startIndex + i + 1}</td><td>${esc(it.name)}${it.batches ? `<div class="s">Batch ${esc(it.batches)}</div>` : ''}</td><td class="n">${formatNumber(it.qty)}</td><td>${esc(it.unit)}</td><td class="n">${formatMoney(it.unit_price)}</td><td class="n">${formatMoney(it.line_total)}</td></tr>`).join('');
  const rows = renderRows(d.items);
  const head = kind === 'delivery' ? '<tr><th>#</th><th>Item</th><th>Batch / expiry</th><th class="n">Qty</th><th>Unit</th><th>Received (tick)</th></tr>' : '<tr><th>#</th><th>Description</th><th class="n">Qty</th><th>Unit</th><th class="n">Unit price</th><th class="n">Amount (UGX)</th></tr>';
  const itemWidths = kind === 'delivery' ? [6, 34, 24, 10, 12, 14] : [6, 38, 10, 12, 16, 18];
  const itemCols = `<colgroup>${itemWidths.map((width) => `<col style="width:${width}%">`).join('')}</colgroup>`;
  const totals = kind === 'delivery' ? '' : `<table class="tot">
    <tr><td>Subtotal</td><td class="n">${formatMoney(d.subtotal)}</td></tr>
    ${Number(d.discount) > 0 ? `<tr><td>Discount</td><td class="n">-${formatMoney(d.discount)}</td></tr>` : ''}
    ${taxed ? `<tr><td>VAT</td><td class="n">${formatMoney(d.tax)}</td></tr>` : ''}
    <tr class="g"><td>TOTAL UGX</td><td class="n">${formatMoney(d.total)}</td></tr>
    ${d.payments.map((p) => `<tr><td>Paid - ${esc(PAYMENT_LABELS[p.method] || p.method)}${p.reference ? ` (${esc(p.reference)})` : ''}</td><td class="n">${formatMoney(p.amount)}</td></tr>`).join('')}
    ${Number(d.change) > 0 ? `<tr><td>Change</td><td class="n">-${formatMoney(Number(d.change))}</td></tr>` : ''}
    <tr class="g"><td>${isProforma ? 'AMOUNT DUE' : Number(d.balance) > 0 ? 'BALANCE DUE' : 'Amount paid'}</td><td class="n">${formatMoney(isProforma ? d.total : Number(d.balance) > 0 ? d.balance : paid)}</td></tr></table>`;
  const sign = kind === 'delivery'
    ? '<div class="sign"><div>Delivered by<br><br>Name &amp; signature ____________________</div><div>Received in good order by<br><br>Name, signature &amp; stamp ____________________<br><br>Date ____________</div></div>'
    : kind === 'receipt'
      ? '<div class="sign"><div>Cashier ____________________</div><div>Customer signature ____________________</div></div>'
    : '<div class="sign"><div>Prepared by ____________________</div><div>Approved by ____________________</div><div>Customer signature &amp; stamp ____________________</div></div>';
  const compactPages = splitPrintItems(d.items, itemsPerPage);
  const compactHtml = layout === 'compact' ? compactPages.map((items, pageIndex) => {
    const lastPage = pageIndex === compactPages.length - 1;
    const pageTitle = `<div class="t"><div><h1>${title}</h1><div class="s">Page ${pageIndex + 1} of ${compactPages.length} · Up to ${itemsPerPage} items per page</div></div><table class="meta">${meta.map(([a, v]) => `<tr><td>${esc(a)}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</table></div>`;
    const recipient = `<div class="t"><div class="box"><div class="l">${kind === 'delivery' ? 'Deliver to' : kind === 'receipt' ? 'Received from' : 'Bill to'}</div>${billTo.map((l, i) => `<div${i === 0 ? ' style="font-weight:bold;font-size:10.5pt"' : ''}>${esc(l)}</div>`).join('')}</div></div>`;
    return `<section class="pm-page compact-page" style="--row-count:${Math.max(1, items.length)}">
      ${letterheadHtml(tpl)}${pageTitle}${recipient}
      ${d.status === 'voided' ? '<div class="void">VOIDED</div>' : ''}
      <div class="compact-items"><table class="items">${itemCols}<thead>${head}</thead><tbody>${renderRows(items, pageIndex * itemsPerPage)}</tbody></table></div>
      ${lastPage ? `${totals}${isProforma ? '<div class="note"><b>PROFORMA ONLY:</b> This document is not a confirmed sale or tax invoice. No stock has been reserved or removed. Availability will be checked again when the sale is confirmed.</div>' : ''}${d.notes ? `<div class="note"><b>Notes:</b> ${esc(d.notes)}</div>` : ''}${(kind === 'invoice' || kind === 'receipt') && (d.footer ?? s?.receipt_footer) ? `<div class="note">${esc(d.footer ?? s?.receipt_footer)}</div>` : ''}${kind === 'receipt' && receiptNotice ? `<div class="note">${esc(receiptNotice)}</div>` : ''}<div class="doc-qr"><span>Scan for pharmacy and document details</span><img src="${qr}" alt="QR code with pharmacy, document and product quantities"></div>${sign}` : '<div class="continuation">Continued on the next page</div>'}
    </section>`;
  }).join('') : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title} ${esc(d.ref)}</title><style>
  ${pageTemplateCss(tpl)}
  body{font-family:Arial,Helvetica,sans-serif;color:#1c2420;font-size:9.5pt}
  .t{display:flex;justify-content:space-between;align-items:flex-start;gap:8mm;margin:2mm 0 5mm}
  .t h1{margin:0;font-size:18pt;color:${c};letter-spacing:.06em;text-align:${titleAlign}}
  .box{border:1px solid #d7ded8;border-radius:2mm;padding:3mm 4mm;min-width:60mm}
  .box .l{font-size:7.5pt;text-transform:uppercase;letter-spacing:.08em;color:#6b7770;margin-bottom:1mm}
  .meta td{padding:.6mm 0}.meta td:first-child{color:#6b7770;padding-right:5mm}
  table.items{width:100%;max-width:100%;border-collapse:collapse;table-layout:fixed;margin-top:2mm}table.items thead{display:table-header-group}table.items tr,.sign,.tot{break-inside:avoid;page-break-inside:avoid}
  table.items th{background:${c};color:#fff;text-align:left;padding:2mm;font-size:8.5pt;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  table.items td{border-bottom:1px solid #e3e8e4;padding:1.8mm 2mm;vertical-align:top;word-break:normal;overflow-wrap:break-word;hyphens:none}
  .n,table.items th.n{text-align:right}.s{font-size:7.5pt;color:#6b7770}
  .tot{margin:4mm 0 0 auto;border-collapse:collapse;min-width:75mm}.tot td{padding:1.2mm 2mm}.tot .g td{font-weight:bold;border-top:1.5px solid ${c};font-size:10.5pt}
  .note{margin-top:5mm;font-size:8.5pt;color:#444}
  .sign{display:flex;gap:8mm;justify-content:space-between;margin-top:14mm;font-size:8.5pt}
  .void{color:#b91c1c;font-weight:bold;font-size:14pt;text-align:center;border:2px solid #b91c1c;padding:2mm;margin:3mm 0}
  .compact-page{height:273mm;min-height:273mm;max-height:273mm;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;background:#fff;margin:0 auto 6mm;box-shadow:0 1mm 4mm #0002;page-break-after:always;break-after:page}
  .compact-page:last-of-type{page-break-after:auto;break-after:auto}
  .compact-page>.t{margin:1mm 0 2mm}
  .compact-page>.t:first-of-type{margin-top:0}
  .compact-page .box{padding:1.5mm 2mm;min-width:50mm}
  .compact-items{flex:1;min-height:0;display:flex;margin-top:1mm}
  .compact-page table.items{height:100%;margin:0}
  .compact-page table.items th{padding:1.2mm 1.5mm;font-size:8pt}
  .compact-page table.items td{padding:1mm 1.3mm;font-size:8pt}
  .compact-page table.items tbody tr{height:calc(100% / var(--row-count))}
  .compact-page .tot{margin-top:2mm}
  .compact-page .note{margin-top:2mm}
  .compact-page .doc-qr{margin-top:2mm;font-size:7pt}
  .compact-page .doc-qr img{width:16mm;height:16mm}
  .compact-page .sign{margin-top:2mm;font-size:7.5pt}
  .continuation{text-align:right;font-size:8pt;color:#6b7770;margin-top:2mm}
  @media print{.compact-page{box-shadow:none;margin:0}.compact-page:last-of-type{page-break-after:auto;break-after:auto}}
  .pm-page{position:relative}.pm-page:before{${watermark ? `content:"";position:absolute;inset:30mm;z-index:0;pointer-events:none;background:url("${b.logo}") center center/70mm auto no-repeat;opacity:.045` : 'content:none'}}.pm-page>*{position:relative;z-index:1}
  .doc-qr{display:flex;justify-content:flex-end;align-items:center;gap:3mm;margin-top:7mm;page-break-inside:avoid;break-inside:avoid;color:#5f6b63;font-size:8pt}.doc-qr img{width:28mm;height:28mm;object-fit:contain}
  </style></head><body>${layout === 'compact' ? compactHtml : `<div class="pm-page">
  ${letterheadHtml(tpl)}
  <div class="t"><div><h1>${title}</h1>${getMode() === 'wholesale' ? '<div class="s">Wholesale</div>' : ''}</div><table class="meta">${meta.map(([a, v]) => `<tr><td>${esc(a)}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</table></div>
  <div class="t"><div class="box"><div class="l">${kind === 'delivery' ? 'Deliver to' : kind === 'receipt' ? 'Received from' : 'Bill to'}</div>${billTo.map((l, i) => `<div${i === 0 ? ' style="font-weight:bold;font-size:10.5pt"' : ''}>${esc(l)}</div>`).join('')}</div></div>
  ${d.status === 'voided' ? '<div class="void">VOIDED</div>' : ''}
  <table class="items">${itemCols}<thead>${head}</thead><tbody>${rows}</tbody></table>
  ${totals}
  ${isProforma ? '<div class="note"><b>PROFORMA ONLY:</b> This document is not a confirmed sale or tax invoice. No stock has been reserved or removed. Availability will be checked again when the sale is confirmed.</div>' : ''}
  ${d.notes ? `<div class="note"><b>Notes:</b> ${esc(d.notes)}</div>` : ''}
  ${(kind === 'invoice' || kind === 'receipt') && (d.footer ?? s?.receipt_footer) ? `<div class="note">${esc(d.footer ?? s?.receipt_footer)}</div>` : ''}
  ${kind === 'receipt' && receiptNotice ? `<div class="note">${esc(receiptNotice)}</div>` : ''}
  <div class="doc-qr"><span>Scan for pharmacy and document details</span><img src="${qr}" alt="QR code with pharmacy, document and product quantities"></div>
  ${sign}
  </div>`} ${footerHtml(tpl)}<script>window.onload=function(){setTimeout(function(){window.print()},250)}<${'/'}script></body></html>`;
}
/** Shows the A4 invoice / delivery note in the in-app preview (Print / Save PDF there). */
export function printInvoice(d: ReceiptData, s: any, kind: DocKind = 'invoice', layout: InvoiceLayout = 'standard'): boolean {
  const label = kind === 'delivery' ? 'Delivery note' : kind === 'receipt' ? 'Cash receipt' : d.status === 'proforma' ? 'Proforma invoice' : 'Invoice';
  const itemsPerPage = normalizePrintItemsPerPage(s?.a4_receipt_items_per_page);
  previewDocument({ title: `${label} ${d.ref}${layout === 'compact' ? ` · ${itemsPerPage} items per page` : ''}`, html: invoiceHtml(d, s, kind, layout), paper: 'a4' });
  return true;
}
/** Sends the selected page layout straight to the browser's printer dialog. */
export function printInvoiceDirect(d: ReceiptData, s: any, kind: DocKind = 'receipt', layout: InvoiceLayout = 'compact') {
  printHtml(invoiceHtml(d, s, kind, layout));
}
