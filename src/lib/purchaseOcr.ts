import { createWorker, PSM } from 'tesseract.js';
import { parsePurchaseOcrTable } from '@/lib/purchasePdf';
import type { PurchaseOcrLine } from '@/lib/purchasePdf';
import type { BulkPurchaseItemRow } from '@/lib/bulkImport';

export type PurchaseOcrProgress = (status: string, progress: number) => void;

export async function parsePurchaseInvoiceImage(file: File, onProgress?: PurchaseOcrProgress, onSupplierSource?: (text: string) => void, signal?: AbortSignal): Promise<BulkPurchaseItemRow[]> {
  if (file.size > 20 * 1024 * 1024) throw new Error('Invoice images must be 20 MB or smaller.');
  if (signal?.aborted) throw new DOMException('Import cancelled.', 'AbortError');
  const assetRoot = `${import.meta.env.BASE_URL}ocr/`;
  const worker = await createWorker('eng', 1, {
    workerPath: `${assetRoot}worker.min.js`,
    corePath: `${assetRoot}tesseract-core-simd-lstm.wasm.js`,
    langPath: `${assetRoot}lang`,
    gzip: false,
    cacheMethod: 'none',
    logger: ({ status, progress }) => onProgress?.(status, progress),
  });
  let termination: Promise<void> | undefined;
  const terminateWorker = () => {
    if (termination) return termination;
    const pending = worker.terminate().then(() => undefined);
    termination = pending;
    void pending.catch(() => undefined);
    return pending;
  };
  const onAbort = () => { void terminateWorker(); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    if (signal?.aborted) throw new DOMException('Import cancelled.', 'AbortError');
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      preserve_interword_spaces: '1',
    });
    const result = await worker.recognize(file, { rotateAuto: true }, { text: true, blocks: true });
    if (signal?.aborted) throw new DOMException('Import cancelled.', 'AbortError');
    const lines: PurchaseOcrLine[] = (result.data.blocks || []).flatMap((block) =>
      block.paragraphs.flatMap((paragraph) => paragraph.lines.map((line) => ({
        words: line.words.map((word) => ({
          text: word.text,
          confidence: word.confidence,
          bbox: word.bbox,
        })),
      }))),
    );
    onSupplierSource?.(result.data.text || '');
    const rows = parsePurchaseOcrTable(lines);
    if (!rows.length) {
      throw new Error('No purchase table could be read from this image. Try a clear, straight-on photo or upload a text-based PDF/Excel file.');
    }
    return rows;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await terminateWorker();
  }
}
