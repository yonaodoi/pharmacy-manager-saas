-- Optional one-time migration export from the previous Supabase-backed version.
-- Run this only if you have existing cloud records you want to preserve.
-- This query reads records only; it does not modify or delete anything.
select jsonb_build_object(
  'product', 'Pharmacy Manager Cloud Export',
  'version', 1,
  'exported_at', now(),
  'tables', jsonb_build_object(
    'settings',       coalesce((select jsonb_agg(to_jsonb(t)) from public.settings t), '[]'::jsonb),
    'categories',     coalesce((select jsonb_agg(to_jsonb(t)) from public.categories t), '[]'::jsonb),
    'suppliers',      coalesce((select jsonb_agg(to_jsonb(t)) from public.suppliers t), '[]'::jsonb),
    'customers',      coalesce((select jsonb_agg(to_jsonb(t)) from public.customers t), '[]'::jsonb),
    'products',       coalesce((select jsonb_agg(to_jsonb(t)) from public.products t), '[]'::jsonb),
    'batches',        coalesce((select jsonb_agg(to_jsonb(t)) from public.batches t), '[]'::jsonb),
    'stock_ledger',   coalesce((select jsonb_agg(to_jsonb(t)) from public.stock_ledger t), '[]'::jsonb),
    'sales',          coalesce((select jsonb_agg(to_jsonb(t)) from public.sales t), '[]'::jsonb),
    'sale_items',     coalesce((select jsonb_agg(to_jsonb(t)) from public.sale_items t), '[]'::jsonb),
    'sale_payments',  coalesce((select jsonb_agg(to_jsonb(t)) from public.sale_payments t), '[]'::jsonb),
    'purchases',      coalesce((select jsonb_agg(to_jsonb(t)) from public.purchases t), '[]'::jsonb),
    'purchase_items', coalesce((select jsonb_agg(to_jsonb(t)) from public.purchase_items t), '[]'::jsonb),
    'expenses',       coalesce((select jsonb_agg(to_jsonb(t)) from public.expenses t), '[]'::jsonb),
    'accounts',       coalesce((select jsonb_agg(to_jsonb(t)) from public.accounts t), '[]'::jsonb),
    'journal_entries',coalesce((select jsonb_agg(to_jsonb(t)) from public.journal_entries t), '[]'::jsonb),
    'audit_log',      coalesce((select jsonb_agg(to_jsonb(t)) from public.audit_log t), '[]'::jsonb),
    'stocktakes',     coalesce((select jsonb_agg(to_jsonb(t)) from public.stocktakes t), '[]'::jsonb),
    'stocktake_items',coalesce((select jsonb_agg(to_jsonb(t)) from public.stocktake_items t), '[]'::jsonb)
  )
) as pharmacy_manager_export;
