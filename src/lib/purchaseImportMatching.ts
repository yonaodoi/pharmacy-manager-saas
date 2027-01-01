import type { BulkPurchaseItemRow } from './bulkImport';
import type { Product } from './types';
import { productNameWithBrand } from './productDisplay';

export type PurchaseImportMatch =
  | { rowIndex: number; status: 'matched'; product: Product }
  | { rowIndex: number; status: 'unmatched' | 'ambiguous' };

const normalized = (value?: string | null) => String(value || '').trim().toLowerCase();

export function matchPurchaseImportRows(records: BulkPurchaseItemRow[], products: Product[]): PurchaseImportMatch[] {
  const indexBy = (values: (product: Product) => (string | null | undefined)[]) => {
    const index = new Map<string, Product[]>();
    for (const product of products) {
      for (const key of new Set(values(product).map(normalized).filter(Boolean))) {
        const matches = index.get(key);
        if (matches) matches.push(product);
        else index.set(key, [product]);
      }
    }
    return index;
  };
  const codeIndex = indexBy((product) => [product.product_code, product.barcode]);
  const nameIndex = indexBy((product) => [productNameWithBrand(product), product.name, product.generic_name, product.brand_name]);
  return records.map((record, rowIndex) => {
    const code = normalized(record.product_code);
    const barcode = normalized(record.barcode);
    const name = normalized(record.name);
    const matches = code
      ? codeIndex.get(code) || []
      : barcode
        ? codeIndex.get(barcode) || []
        : name
          ? (nameIndex.get(name) || []).filter((product) => !normalized(record.strength) || normalized(product.strength) === normalized(record.strength))
          : [];
    const product = matches[0];
    if (matches.length === 1 && product) return { rowIndex, status: 'matched', product };
    return { rowIndex, status: matches.length ? 'ambiguous' : 'unmatched' };
  });
}
