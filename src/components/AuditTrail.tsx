import { useEffect, useMemo, useState } from 'react';
import { localDb, formatDate, formatDateTime, apiRequest } from '@/lib/local-db';
import { useAuth } from '@/lib/auth';
import { Card, PageHeader, EmptyState, Badge, Select, ExportMenu, StatPill, Modal, Button, CollapsibleSection, promptDialog, toast } from '@/components/ui';
import { ExportColumn } from '@/lib/exports';
import { Search } from 'lucide-react';
import { describeAudit, auditText, ACTION_LABEL, ENTITY_LABEL } from '@/lib/auditText';
import { auditTargetPage, saveAuditTarget } from '@/lib/auditTarget';
import type { Page } from '@/components/AppShell';

interface AuditRow {
  id: string;
  user_id: string | null;
  actor_name?: string | null;
  actor_email?: string | null;
  actor_role?: string | null;
  action: string;
  entity: string | null;
  entity_id: string | null;
  details: Record<string, any> | null;
  created_at: string;
  actor?: { full_name: string; email: string; role: string } | null;
}

const ACTION_TONE: Record<string, 'green' | 'red' | 'amber' | 'blue' | 'gray'> = {
  delete: 'red',
  delete_user: 'red',
  void: 'red',
  restore: 'amber',
  close: 'blue',
  reopen: 'amber',
  complete: 'green',
  create: 'green',
  create_staff: 'green',
  update: 'amber',
  insert: 'green',
  login: 'blue',
  logout: 'gray',
};

export function AuditTrail({ onNavigate }: { onNavigate: (page: Page) => void }) {
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'admin';
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('all');
  const [entityFilter, setEntityFilter] = useState('all');
  const [selected, setSelected] = useState<AuditRow | null>(null);
  const openAffected = (row: AuditRow) => {
    if (!row.entity_id) { setSelected(row); return; }
    saveAuditTarget({ entity: row.entity, entity_id: row.entity_id });
    setSelected(null);
    onNavigate(auditTargetPage(row.entity));
  };

  const load = async () => {
    setLoading(true);
    const { data, error } = await localDb
      .from('audit_log')
      .select('*, actor:profiles!audit_log_user_id_fkey(full_name, email, role)')
      .order('created_at', { ascending: false })
      .limit(3000);
    if (error) {
      // Fallback: try without the join in case the FK name differs
      const { data: flat } = await localDb.from('audit_log').select('*').order('created_at', { ascending: false }).limit(500);
      setRows((flat || []) as AuditRow[]);
    } else {
      setRows((data || []) as AuditRow[]);
    }
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, []);

  const entities = useMemo(() => {
    const set = new Set<string>();
    rows.forEach((r) => { if (r.entity) set.add(r.entity); });
    return Array.from(set).sort();
  }, [rows]);

  const actions = useMemo(() => {
    const set = new Set<string>();
    rows.forEach((r) => { if (r.action) set.add(r.action); });
    return Array.from(set).sort();
  }, [rows]);

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (actionFilter !== 'all' && r.action !== actionFilter) return false;
      if (entityFilter !== 'all' && r.entity !== entityFilter) return false;
      if (search) {
        const q = search.toLowerCase();
        const actor = r.actor?.full_name || r.actor_name || r.actor?.email || r.actor_email || '';
        const hay = `${r.action} ${r.entity || ''} ${actor} ${auditText(r)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, search, actionFilter, entityFilter]);

  const counts = useMemo(() => {
    const byAction: Record<string, number> = {};
    filtered.forEach((r) => { byAction[r.action] = (byAction[r.action] || 0) + 1; });
    return byAction;
  }, [filtered]);

  if (!isAdmin) {
    return (
      <div>
        <PageHeader title="Audit Trail" subtitle="Who did what, and when" />
        <EmptyState message="Only administrators can view the audit trail." />
      </div>
    );
  }

  const clearAudit = async () => {
    const typed = await promptDialog({ title: 'Clear audit trail?', danger: true, confirmLabel: 'Clear audit trail', message: <div className="space-y-2 text-sm"><p>This will delete audit trail entries. This is an admin-only action.</p><p>Type <strong>CLEAR AUDIT TRAIL</strong> to confirm.</p></div>, input: { label: 'Confirmation', required: true, mustEqual: 'CLEAR AUDIT TRAIL' } });
    if (!typed) return;
    try {
      await apiRequest('/api/audit/clear', { confirm: 'CLEAR AUDIT TRAIL' }, 'POST');
      toast('Audit trail cleared.', 'success');
      await load();
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };

  return (
    <div>
      <PageHeader
        title="Audit Trail"
        subtitle="Who did what"
        action={<div className="flex flex-wrap gap-2"><Button variant="danger" onClick={() => void clearAudit()}>Clear audit trail</Button><ExportMenu baseName="audit-trail" columns={exportCols} rows={filtered} options={{ title: 'Audit Trail', sheetName: 'Audit' }} /></div>}
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
        <StatPill label="Entries shown" value={String(filtered.length)} />
        <StatPill label="Deletions" value={String(counts.delete || 0)} tone="red" />
        <StatPill label="Voids" value={String(counts.void || 0)} tone="amber" />
        <StatPill label="Updates" value={String(counts.update || 0)} />
      </div>

      <CollapsibleSection id="audit-filters" title="Search & filter audit entries" className="mb-4"><div className="p-3 flex flex-wrap gap-2 items-end">
        <div className="relative flex-1 min-w-[220px]">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by person, record or what happened…"
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none text-sm bg-white"
          />
        </div>
        <Select className="w-44" value={actionFilter} onChange={(e) => setActionFilter(e.target.value)}>
          <option value="all">All actions</option>
          {actions.map((a) => <option key={a} value={a}>{ACTION_LABEL(a)}</option>)}
        </Select>
        <Select className="w-44" value={entityFilter} onChange={(e) => setEntityFilter(e.target.value)}>
          <option value="all">All entities</option>
          {entities.map((e) => <option key={e} value={e}>{ENTITY_LABEL(e)}</option>)}
        </Select>
      </div></CollapsibleSection>

      {loading ? (
        <div className="text-center py-16 text-sm text-gray-400">Loading audit log…</div>
      ) : filtered.length === 0 ? (
        <EmptyState message="No audit entries match your filters." />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">When</th>
                  <th className="text-left px-4 py-3 font-medium">Who</th>
                  <th className="text-left px-4 py-3 font-medium">What happened</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((r) => {
                  const tone = ACTION_TONE[r.action] || 'gray';
                  const text = describeAudit(r);
                  return (
                    <tr key={r.id} className="hover:bg-gray-50 align-top">
                      <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{formatDate(r.created_at)}<div className="text-xs text-gray-400">{new Date(r.created_at).toLocaleTimeString('en-GB')}</div></td>
                      <td className="px-4 py-3">
                        {r.actor || r.actor_name || r.actor_email ? (
                          <div>
                            <div className="font-medium text-gray-800">{r.actor?.full_name || r.actor_name}</div>
                            <div className="text-xs text-gray-400"><span className="capitalize">{r.actor?.role || r.actor_role}</span>{(r.actor?.email || r.actor_email) ? ` · ${r.actor?.email || r.actor_email}` : ''}</div>
                          </div>
                        ) : (
                          <span className="text-gray-400 text-xs">System / unknown</span>
                        )}
                      </td>
                      <td className="px-4 py-3 max-w-xl" data-testid="audit-text">
                        <button type="button" onClick={() => openAffected(r)} className="text-left rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" aria-label={`Open affected record: ${text.summary}`}>
                          <span className="flex items-start gap-2"><Badge color={tone}>{ACTION_LABEL(r.action)}</Badge><span className="font-medium text-gray-800 hover:text-brand-700 hover:underline">{text.summary}</span></span>
                        </button>
                        {r.entity_id && <button type="button" onClick={() => setSelected(r)} className="ml-2 text-xs text-brand-700 hover:underline">Details</button>}
                        {text.lines.length > 0 && <ul className="mt-1 ml-1 space-y-0.5 text-xs text-gray-600 list-disc list-inside">{text.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {selected && (() => {
        const detail = describeAudit(selected);
        return <Modal open onClose={() => setSelected(null)} title={detail.summary} subtitle={`${formatDate(selected.created_at)} · ${selected.actor?.full_name || selected.actor_name || 'System / unknown'}`} size="md" footer={<Button onClick={() => setSelected(null)}>Close</Button>}>
          <div className="space-y-3">
            <div className="text-sm text-gray-600"><strong>Action:</strong> {ACTION_LABEL(selected.action)}{selected.entity ? <> · <strong>Record type:</strong> {ENTITY_LABEL(selected.entity)}</> : null}</div>
            {detail.lines.length ? <ul className="space-y-2 text-sm text-gray-700 list-disc list-inside">{detail.lines.map((line, i) => <li key={i}>{line}</li>)}</ul> : <p className="text-sm text-gray-500">No additional details were recorded.</p>}
          </div>
        </Modal>;
      })()}
    </div>
  );
}


const exportCols: ExportColumn[] = [
  { key: 'created_at', label: 'Timestamp', format: (v) => formatDateTime(v) },
  { key: 'actor', label: 'Actor', format: (_v, r: any) => r.actor?.full_name || r.actor_name || r.actor?.email || r.actor_email || 'System' },
  { key: 'actor', label: 'Actor Email', format: (_v, r: any) => r.actor?.email || r.actor_email || '' },
  { key: 'actor', label: 'Actor Role', format: (_v, r: any) => r.actor?.role || r.actor_role || '' },
  { key: 'action', label: 'Action', format: (v) => ACTION_LABEL(String(v || '')) },
  { key: 'entity', label: 'Record', format: (v) => ENTITY_LABEL((v as string) || null) },
  { key: 'details', label: 'What happened', format: (_v, r: any) => auditText(r) },
];
