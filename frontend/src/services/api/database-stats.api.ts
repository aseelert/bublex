/** Storage statistics of the SQLite database (GET /api/database/sqlite/stats). Read-only. */
import { apiClient } from './client';
import type { StorageTable } from '../../utils/storage/storageStats';

export interface FolderSize { path: string; bytes: number; files: number }
export interface AttachmentRow { id: string; name: string; note_id: number | null; account_id: number | null; kind: string; bytes: number }

export interface SqliteStats {
  file: { db?: number; wal?: number; shm?: number; total_bytes: number; path: string };
  pages: { page_size: number; page_count: number; freelist_count: number; freelist_bytes: number; journal_mode: string; auto_vacuum: number };
  size_source: 'dbstat' | 'estimate';
  tables_bytes: number;
  indexes_bytes: number;
  tables: StorageTable[];
  attachments: { count: number; total_bytes: number; by_kind: { kind: string; count: number; bytes: number }[]; largest: AttachmentRow[] } | null;
  folders: { vector_store: FolderSize | null; backups: FolderSize | null; migration_backups: FolderSize | null };
}

export const getSqliteStats = async (): Promise<SqliteStats> => (await apiClient.get('/database/sqlite/stats')).data;

export interface MigrationCopy { name: string; created_at: string; size_bytes: number }
export interface MigrationCopyPlan { rule: string; kept: MigrationCopy[]; remove: MigrationCopy[]; total_bytes: number; remove_bytes: number }
export interface CompactResult {
  backup: string;
  before: { db: number; wal: number; shm: number; total: number };
  after: { db: number; wal: number; shm: number; total: number };
  saved_bytes: number;
  duration_ms: number;
}

export const compactDatabase = async (): Promise<CompactResult> => (await apiClient.post('/database/sqlite/compact')).data;
export const getMigrationCopyPlan = async (): Promise<MigrationCopyPlan> => (await apiClient.get('/database/sqlite/migration-backups')).data;
export const cleanupMigrationCopies = async (): Promise<{ deleted: string[]; deleted_bytes: number }> =>
  (await apiClient.post('/database/sqlite/migration-backups/cleanup')).data;
