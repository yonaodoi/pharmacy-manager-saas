import { localDb } from '@/lib/local-db';
import { Profile, RecordArchiveModule } from '@/lib/types';

export type ArchivedRecord = {
  id: string;
  table: string;
  module: RecordArchiveModule;
  module_label: string;
  label: string;
  archived_at: string;
  archived_by_name: string | null;
};

export function canArchiveModule(profile: Profile | null | undefined, module: RecordArchiveModule) {
  return profile?.is_owner === true || profile?.archive_permissions?.[module] === true;
}

export function canArchiveAnyModule(profile: Profile | null | undefined) {
  return profile?.is_owner === true || Object.values(profile?.archive_permissions || {}).some((allowed) => allowed === true);
}

export function activeRecords<T>(records: T[] | null | undefined): T[] {
  return (records || []).filter((record) => !(typeof record === 'object' && record !== null && 'archived_at' in record && Boolean((record as { archived_at?: unknown }).archived_at)));
}

export async function archiveRecord(table: string, recordId: string, module: RecordArchiveModule) {
  return localDb.rpc('archive_record', { p_table: table, p_record_id: recordId, p_module: module });
}

export async function restoreArchivedRecord(table: string, recordId: string, module: RecordArchiveModule) {
  return localDb.rpc('restore_archived_record', { p_table: table, p_record_id: recordId, p_module: module });
}

export async function listArchivedRecords() {
  return localDb.rpc('list_archived_records', {});
}
