import { useEffect, useState } from 'react';
import { Wrench } from 'lucide-react';
import AiBubbles from '../common/AiBubbles';
import {
  cleanupMigrationCopies, compactDatabase, getMigrationCopyPlan, type CompactResult, type MigrationCopyPlan,
} from '../../services/api/database-stats.api';
import { getErrorMessage } from '../../utils/errorHandler';
import { formatBytes } from '../../utils/storage/storageStats';
import { confirmDialog } from '../common/confirmDialog';

/** Compact database (VACUUM, backup first) and the migration-copy retention rule with a "Clean up now" button. */
export function StorageMaintenance({ onChanged }: { onChanged?: () => void }) {
  const [plan, setPlan] = useState<MigrationCopyPlan | null>(null);
  const [busy, setBusy] = useState<'compact' | 'cleanup' | null>(null);
  const [result, setResult] = useState<CompactResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadPlan = () => getMigrationCopyPlan().then(setPlan).catch(() => setPlan(null));
  useEffect(() => { void loadPlan(); }, []);

  const compact = async () => {
    if (!(await confirmDialog({ title: 'Compact the database?', message: 'A verified backup is taken first, then the file is rebuilt (VACUUM). This can take a minute for a large database and needs free disk space of about twice its size.', confirmLabel: 'Compact' }))) return;
    setBusy('compact'); setMessage(null); setResult(null);
    try {
      setResult(await compactDatabase());
      onChanged?.();
    } catch (e) { setMessage(getErrorMessage(e)); } finally { setBusy(null); }
  };

  const cleanup = async () => {
    if (!plan || plan.remove.length === 0) return;
    const list = plan.remove.map((c) => `${c.name} (${formatBytes(c.size_bytes)})`).join('\n');
    if (!(await confirmDialog({ title: 'Delete old migration copies?', message: `Delete these ${plan.remove.length} old migration copies (${formatBytes(plan.remove_bytes)})?\n\n${list}`, confirmLabel: 'Delete' }))) return;
    setBusy('cleanup'); setMessage(null);
    try {
      const r = await cleanupMigrationCopies();
      setMessage(`Deleted ${r.deleted.length} copies (${formatBytes(r.deleted_bytes)}).`);
      await loadPlan();
      onChanged?.();
    } catch (e) { setMessage(getErrorMessage(e)); } finally { setBusy(null); }
  };

  return (
    <section className="stg-card stg-maint" aria-label="Maintenance">
      <header className="stg-head">
        <span className="stg-ico"><Wrench className="w-4 h-4" /></span>
        <h3>Maintenance</h3>
      </header>
      <div className="stg-row">
        <button type="button" className="stg-btn stg-btn-pri" disabled={busy !== null} onClick={compact}>
          {busy === 'compact' ? <AiBubbles variant="dots" label="Compacting" /> : 'Compact database'}
        </button>
        <span className="stg-sub">Frees the space of deleted data (and of attachments you moved to a folder). A backup is taken first.</span>
      </div>
      {result && (
        <p className="stg-sub" role="status">
          Before {formatBytes(result.before.total)}, after {formatBytes(result.after.total)}
          {result.saved_bytes > 0 ? `: ${formatBytes(result.saved_bytes)} freed.` : '.'} Backup: {result.backup}
        </p>
      )}

      <h4 className="stg-h4">Copies made before a database upgrade</h4>
      {plan && (
        <>
          <p className="stg-sub">{plan.rule} {plan.kept.length} kept ({formatBytes(plan.total_bytes - plan.remove_bytes)}), {plan.remove.length} would be removed ({formatBytes(plan.remove_bytes)}). Older ones are also removed automatically after a successful upgrade.</p>
          {plan.remove.length > 0 && (
            <ul className="stg-files">{plan.remove.map((c) => <li key={c.name}><span className="n">{c.name}</span><span className="r">{formatBytes(c.size_bytes)}</span></li>)}</ul>
          )}
          <div className="stg-row">
            <button type="button" className="stg-btn" disabled={busy !== null || plan.remove.length === 0} onClick={cleanup}>Clean up now</button>
          </div>
        </>
      )}
      {message && <p className="stg-sub" role="status">{message}</p>}
    </section>
  );
}
