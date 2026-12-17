import type { Supplier } from './types';
import type { BulkPurchaseItemRow } from './bulkImport';

export interface PurchaseSupplierDetection {
  candidateName: string | null;
  candidateEmail: string | null;
  candidatePhone: string | null;
  supplier: Supplier | null;
  confidence: 'high' | 'medium' | 'low' | 'none';
  score: number;
  status: 'matched' | 'needs-confirmation' | 'not-found' | 'ambiguous' | 'not-detected';
  source: 'header' | 'rows' | 'text' | 'none';
}

const normalize = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const digits = (value: string) => value.replace(/\D/g, '');

export function detectPurchaseSupplier(sourceText: string, rows: BulkPurchaseItemRow[], suppliers: Supplier[]): PurchaseSupplierDetection {
  const lines = sourceText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const labeled = (pattern: RegExp) => lines.map((line) => pattern.exec(line)?.[1]?.trim()).find(Boolean) || '';
  const headerName = labeled(/^(?:supplier(?:\s+name)?|vendor(?:\s+name)?|seller|from|company(?:\s+name)?)\s*[:#-]\s*(.+)$/i);
  const headerEmail = labeled(/^(?:supplier\s+)?e-?mail\s*[:#-]\s*([^\s,;]+)/i);
  const headerPhone = labeled(/^(?:supplier\s+)?(?:phone|tel(?:ephone)?)\s*[:#-]\s*(.+)$/i);
  const rowNames = [...new Set(rows.map((row) => String(row.supplier || '').trim()).filter(Boolean))];
  if (!headerName && rowNames.length > 1) {
    return { candidateName: null, candidateEmail: headerEmail || null, candidatePhone: headerPhone || null, supplier: null, confidence: 'none', score: 0, status: 'ambiguous', source: 'rows' };
  }
  const candidateName = headerName || rowNames[0] || '';
  const candidateEmail = headerEmail || '';
  const candidatePhone = headerPhone || '';
  const normalizedText = normalize(sourceText);
  const emailMatches = suppliers.filter((supplier) =>
    !!supplier.email && (supplier.email.trim().toLowerCase() === candidateEmail.toLowerCase() ||
      normalizedText.includes(supplier.email.trim().toLowerCase())));
  const candidatePhoneDigits = digits(candidatePhone);
  const phoneMatches = suppliers.filter((supplier) => {
    const savedPhone = digits(supplier.phone || '');
    return savedPhone.length >= 7 && (savedPhone === candidatePhoneDigits || digits(sourceText).includes(savedPhone));
  });
  const normalizedName = normalize(candidateName);
  const nameMatches = suppliers.filter((supplier) => {
    const savedName = normalize(supplier.name);
    return !!savedName && (normalizedName ? savedName === normalizedName : savedName.length >= 4 && normalizedText.includes(savedName));
  });
  const exactMatches = [emailMatches, phoneMatches, nameMatches].filter((matches) => matches.length > 0);
  const exactIds = new Set(exactMatches.flatMap((matches) => matches.map((supplier) => supplier.id)));
  if (exactIds.size > 1 || exactMatches.some((matches) => matches.length > 1)) {
    return { candidateName: candidateName || null, candidateEmail: candidateEmail || null, candidatePhone: candidatePhone || null, supplier: null, confidence: 'none', score: 0, status: 'ambiguous', source: headerName || headerEmail || headerPhone ? 'header' : rowNames.length ? 'rows' : 'text' };
  }
  const exact = exactMatches[0]?.[0];
  if (exact) {
    const score = emailMatches.includes(exact) ? 100 : phoneMatches.includes(exact) ? 98 : 95;
    return { candidateName: candidateName || exact.name, candidateEmail: candidateEmail || exact.email, candidatePhone: candidatePhone || exact.phone, supplier: exact, confidence: 'high', score, status: 'matched', source: headerName || headerEmail || headerPhone ? 'header' : rowNames.length ? 'rows' : 'text' };
  }
  if (!candidateName && !candidateEmail && !candidatePhone) {
    return { candidateName: null, candidateEmail: null, candidatePhone: null, supplier: null, confidence: 'none', score: 0, status: 'not-detected', source: 'none' };
  }
  if (candidateName) {
    const candidateWords = new Set(normalizedName.split(' ').filter((word) => word.length > 2));
    const suggestions = suppliers.map((supplier) => {
      const savedWords = new Set(normalize(supplier.name).split(' ').filter((word) => word.length > 2));
      const overlap = [...candidateWords].filter((word) => savedWords.has(word)).length;
      const score = candidateWords.size && savedWords.size ? overlap / Math.max(candidateWords.size, savedWords.size) : 0;
      return { supplier, score };
    }).filter((candidate) => candidate.score >= 0.6).sort((a, b) => b.score - a.score);
    if (suggestions.length && (!suggestions[1] || suggestions[0].score > suggestions[1].score)) {
      const score = Math.round(suggestions[0].score * 100);
      return { candidateName, candidateEmail: candidateEmail || null, candidatePhone: candidatePhone || null, supplier: suggestions[0].supplier, confidence: score >= 80 ? 'medium' : 'low', score, status: 'needs-confirmation', source: headerName ? 'header' : rowNames.length ? 'rows' : 'text' };
    }
    if (suggestions.length && suggestions[0].score === suggestions[1]?.score) {
      return { candidateName, candidateEmail: candidateEmail || null, candidatePhone: candidatePhone || null, supplier: null, confidence: 'none', score: Math.round(suggestions[0].score * 100), status: 'ambiguous', source: headerName ? 'header' : rowNames.length ? 'rows' : 'text' };
    }
  }
  return { candidateName: candidateName || null, candidateEmail: candidateEmail || null, candidatePhone: candidatePhone || null, supplier: null, confidence: 'none', score: 0, status: 'not-found', source: headerName ? 'header' : headerEmail || headerPhone ? 'header' : rowNames.length ? 'rows' : 'text' };
}
