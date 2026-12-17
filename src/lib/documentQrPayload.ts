import type { Branding } from '@/lib/letterhead';

export type DocumentQrItem = { name: string; quantity?: string | number; unit?: string };

const plain = (value: unknown, max = 90) => Array.from(String(value ?? ''), (character) => {
  const codePoint = character.codePointAt(0) ?? 0;
  return codePoint < 32 || codePoint === 127 ? ' ' : character;
}).join('').replace(/\s+/g, ' ').trim().slice(0, max);

export function documentQrPayload(branding: Branding, documentType: string, reference: string, items: DocumentQrItem[] = []) {
  const lines = [
    `Pharmacy: ${plain(branding.name, 60) || 'Pharmacy'}`,
    `Document: ${plain(documentType, 30)}`,
    `Reference: ${plain(reference, 40)}`,
    branding.phone && `Phone: ${plain(branding.phone, 35)}`,
    branding.address && `Address: ${plain(branding.address, 55)}`,
    branding.email && `Email: ${plain(branding.email, 45)}`,
    branding.tin && `TIN: ${plain(branding.tin, 25)}`,
    branding.website && `Website: ${plain(branding.website, 40)}`,
  ].filter((line): line is string => !!line);
  if (items.length) {
    lines.push('Products (quantities only):');
    let remaining = 0;
    for (const item of items.slice(0, 5)) {
      const line = `- ${plain(item.name, 42)}${item.quantity !== undefined ? ` | ${plain(item.quantity, 12)}${item.unit ? ` ${plain(item.unit, 8)}` : ''}` : ''}`;
      if (lines.join('\n').length + line.length + 1 <= 600) lines.push(line);
      else remaining++;
    }
    remaining += Math.max(0, items.length - 5);
    const note = `${remaining} more item(s) on printed document.`;
    if (remaining && lines.join('\n').length + note.length + 1 <= 600) lines.push(note);
  }
  return lines.join('\n');
}
