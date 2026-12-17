import type { Page } from '@/components/AppShell';

const AUDIT_TARGET_KEY = 'pm-audit-target';

export type AuditTarget = { entity: string | null; entity_id: string | null };

export function auditTargetPage(entity: string | null): Page {
  switch (entity) {
    case 'product': case 'products': case 'batch': case 'batches': case 'category': case 'categories': case 'supplier': case 'suppliers':
      return entity === 'supplier' || entity === 'suppliers' ? 'suppliers' : 'products';
    case 'sale': case 'sales': case 'sale_items': case 'sale_payments':
      return 'pos';
    case 'purchase': case 'purchases': case 'purchase_items':
      return 'purchases';
    case 'supplier_payment': case 'supplier_payments':
      return 'suppliers';
    case 'customer': case 'customers': case 'customer_payments':
      return 'customers';
    case 'expense': case 'expenses':
      return 'expenses';
    case 'stocktake': case 'stocktakes': case 'stocktake_items':
      return 'stocktake';
    case 'accounts': case 'journal_entries': case 'financing_parties': case 'financing_movements':
      return 'accounting';
    case 'profile': case 'profiles': case 'staff': case 'settings': case 'report_templates': case 'expense_categories':
      return 'settings';
    case 'audit_log':
      return 'audit';
    default:
      return 'settings';
  }
}

export function saveAuditTarget(target: AuditTarget) {
  try { sessionStorage.setItem(AUDIT_TARGET_KEY, JSON.stringify(target)); } catch { /* ignore */ }
}

export function takeAuditTarget(page: Page): AuditTarget | null {
  try {
    const raw = sessionStorage.getItem(AUDIT_TARGET_KEY);
    if (!raw) return null;
    const target = JSON.parse(raw) as AuditTarget;
    if (auditTargetPage(target.entity) !== page) return null;
    sessionStorage.removeItem(AUDIT_TARGET_KEY);
    return target;
  } catch {
    return null;
  }
}
