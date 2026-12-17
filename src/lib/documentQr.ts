import { create } from 'qrcode';
import type { Branding } from '@/lib/letterhead';
import { documentQrPayload, type DocumentQrItem } from '@/lib/documentQrPayload';

export { documentQrPayload } from '@/lib/documentQrPayload';
export type { DocumentQrItem } from '@/lib/documentQrPayload';

export function documentQrDataUrl(branding: Branding, documentType: string, reference: string, items: DocumentQrItem[] = []) {
  const code = create(documentQrPayload(branding, documentType, reference, items), { errorCorrectionLevel: 'M' });
  const quietModules = 4;
  const pixelsPerModule = 6;
  const size = (code.modules.size + quietModules * 2) * pixelsPerModule;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The browser could not prepare the document QR code.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, size, size);
  context.fillStyle = '#111';
  for (let row = 0; row < code.modules.size; row++) {
    for (let column = 0; column < code.modules.size; column++) {
      if (code.modules.get(row, column)) {
        context.fillRect((column + quietModules) * pixelsPerModule, (row + quietModules) * pixelsPerModule, pixelsPerModule, pixelsPerModule);
      }
    }
  }
  return canvas.toDataURL('image/png');
}
