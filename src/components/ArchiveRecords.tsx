import { useCallback, useEffect, useState } from 'react';
import { Archive, RotateCcw } from 'lucide-react';
import { Button, Card, EmptyState, Loading, PageHeader, confirmDialog, toast, CollapsibleSection } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { archiveRecord, canArchiveModule, listArchivedRecords, restoreArchivedRecord, type ArchivedRecord } from '@/lib/recordArchive';
import { formatDateTime } from '@/lib/local-db';
import type { RecordArchiveModule } from '@/lib/types';

export function ArchiveRecordAction({ table, recordId, module, recordName, onArchived }: {
  table: string;
  recordId: string;
  module: RecordArchiveModule;
  recordName: string;
  onArchived: () => void;
}) {
  const { profile } = useAuth();
  const [busy, setBusy] = useState(false);
  if (!canArchiveModule(profile, module)) return null;
  const archive = async () => {
    if (!(await confirmDialog({
      title: `Archive ${recordName}?`,
      message: 'It will be hidden from active lists. Posted stock, balances, reports and accounting effects stay unchanged; you can restore it later.',
      confirmLabel: 'Archive record',
      danger: true,
    }))) return;
    setBusy(true);
    const { error } = await archiveRecord(table, recordId, module);
    setBusy(false);
    if (error) { toast(error.message, 'error'); return; }
    toast(`${recordName} archived.`, 'success');
    onArchived();
  };
  return <Button size="sm" variant="ghost" loading={busy} disabled={busy} aria-label={`Archive ${recordName}`} title="Archive record" onClick={() => void archive()}><Archive size={14} /> Archive</Button>;
}

export function ArchiveRecords() {
  const { profile } = useAuth();
  const [records, setRecords] = useState<ArchivedRecord[] | null>(null);
  const load = useCallback(async () => {
    const { data, error } = await listArchivedRecords();
    if (error) { toast(error.message, 'error'); return; }
    setRecords(Array.isArray(data) ? data as ArchivedRecord[] : []);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const restore = async (record: ArchivedRecord) => {
    const { error } = await restoreArchivedRecord(record.table, record.id, record.module);
    if (error) { toast(error.message, 'error'); return; }
    toast(`${record.label} restored. Posted records were not reprocessed.`, 'success');
    void load();
  };
  return (
    <div>
      <PageHeader title="Archived records" subtitle="Restore records without replaying stock, payments or accounting." action={<Button variant="outline" onClick={() => void load()}>Refresh</Button>} />
      {records === null ? <Loading /> : records.length === 0 ? (
        <Card><EmptyState message={profile?.is_owner ? 'No records are archived.' : 'No archived records are available for the modules your account can manage.'} icon={<Archive size={20} />} /></Card>
      ) : (
        <CollapsibleSection id="archive-record-list" title="Archived items" subtitle={`${records.length} record${records.length === 1 ? '' : 's'} available to restore.`}>
          <div className="overflow-x-auto">
            <table className="pm-table">
              <thead><tr><th>Module</th><th>Record</th><th>Archived</th><th>Archived by</th><th></th></tr></thead>
              <tbody>{records.map((record) => (
                <tr key={`${record.table}:${record.id}`}>
                  <td>{record.module_label}</td>
                  <td className="font-medium">{record.label}</td>
                  <td className="whitespace-nowrap">{formatDateTime(record.archived_at)}</td>
                  <td>{record.archived_by_name || 'Unknown'}</td>
                  <td className="text-right"><Button size="sm" variant="outline" aria-label={`Restore ${record.label}`} onClick={() => void restore(record)}><RotateCcw size={14} /> Restore</Button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </CollapsibleSection>
      )}
    </div>
  );
}
