import { useEffect, useState } from 'react';
import { HardDrive } from 'lucide-react';
import AiBubbles from '../common/AiBubbles';
import { StorageMaintenance } from './StorageMaintenance';
import { getSqliteStats, type SqliteStats } from '../../services/api/database-stats.api';
import { formatBytes, rankTables, sharePercent, stackSegments, storageHints } from '../../utils/storage/storageStats';

const SEG_LABEL = { tables: 'Tables', indexes: 'Indexes', free: 'Free pages' } as const;

/** "Where does the space go": storage overview on top of the SQLite browser. Read-only. */
export function StorageCard() {
  const [stats, setStats] = useState<SqliteStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [tick, setTick] = useState(0);
  const reload = () => setTick((n) => n + 1);

  useEffect(() => {
    let alive = true;
    getSqliteStats().then((s) => alive && setStats(s)).catch(() => alive && setError('Could not read the storage statistics.'));
    return () => { alive = false; };
  }, [tick]);

  if (error) return <div className="stg-card stg-err">{error}</div>;
  if (!stats) {
    return <div className="stg-card"><AiBubbles variant="field" label="Measuring storage" /></div>;
  }

  const free = stats.pages.freelist_bytes;
  const segs = stackSegments(stats.tables_bytes, stats.indexes_bytes, free);
  const ranked = rankTables(stats.tables, 8);
  const att = stats.attachments;
  const hints = storageHints(free, att?.total_bytes ?? 0, stats.tables_bytes);
  const extra = (stats.file.wal ?? 0) + (stats.file.shm ?? 0);
  const folders: [string, SqliteStats['folders']['vector_store']][] = [
    ['Vector store', stats.folders.vector_store],
    ['Backups', stats.folders.backups],
    ['Migration backups', stats.folders.migration_backups],
  ];

  return (
    <section className="stg-card" aria-label="Storage">
      <header className="stg-head">
        <span className="stg-ico"><HardDrive className="w-4 h-4" /></span>
        <h3>Storage</h3>
        <span className="stg-total">{formatBytes(stats.file.total_bytes)}</span>
        <span className="stg-sub">
          {stats.pages.page_count.toLocaleString('en-US')} pages x {formatBytes(stats.pages.page_size)} · journal {stats.pages.journal_mode}
          {extra > 0 ? ` · WAL/SHM ${formatBytes(extra)}` : ''}
        </span>
      </header>

      <div className="stg-bar" role="img" aria-label="Tables, indexes and free pages">
        {segs.filter((s) => s.pct > 0).map((s) => (
          <i key={s.key} className={`stg-seg stg-seg-${s.key}`} style={{ flexBasis: `${s.pct}%` }} title={`${SEG_LABEL[s.key]}: ${formatBytes(s.bytes)}`} />
        ))}
      </div>
      <ul className="stg-legend">
        {segs.map((s) => (
          <li key={s.key}><i className={`stg-dot stg-seg-${s.key}`} />{SEG_LABEL[s.key]} <b>{formatBytes(s.bytes)}</b> <span>{s.pct}%</span></li>
        ))}
      </ul>
      {hints.length > 0 && <ul className="stg-hints">{hints.map((h) => <li key={h}>{h}</li>)}</ul>}

      <div className="stg-grid">
        <div className="stg-panel">
          <h4>Biggest tables</h4>
          <table className="stg-table">
            <thead><tr><th>Table</th><th className="r">Rows</th><th className="r">Size</th><th className="r">Share</th></tr></thead>
            <tbody>
              {ranked.map((t, i) => (
                <tr key={t.name} className={i === 0 ? 'top' : undefined} title={t.indexes.length ? `Indexes: ${t.indexes.map((x) => `${x.name} ${formatBytes(x.bytes)}`).join(', ')}` : undefined}>
                  <td className="n">{t.name}</td>
                  <td className="r">{t.rows.toLocaleString('en-US')}</td>
                  <td className="r">{formatBytes(t.total_bytes)}</td>
                  <td className="r">{t.share}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="stg-panel">
          <h4>Attachments</h4>
          {att ? (
            <>
              <p className="stg-att">
                Attachments (images and files) take <b>{formatBytes(att.total_bytes)}</b> of {formatBytes(stats.file.total_bytes)}
                {' '}({sharePercent(att.total_bytes, stats.file.total_bytes)}%) in {att.count} items
                {att.by_kind.length > 0 && ` (${att.by_kind.map((k) => `${k.count} ${k.kind}`).join(', ')})`}.
              </p>
              <ol className="stg-files">
                {att.largest.map((f) => (
                  <li key={f.id}>
                    {f.note_id && f.account_id ? (
                      <a href={`/?account=${f.account_id}&note=${f.note_id}`} title="Open the note" className="n">{f.name}</a>
                    ) : <span className="n">{f.name}</span>}
                    <span className="r">{formatBytes(f.bytes)}</span>
                  </li>
                ))}
              </ol>
            </>
          ) : <p className="stg-att">No attachments table.</p>}
        </div>
      </div>

      <div className="stg-tiles">
        {folders.map(([label, f]) => (
          <div key={label} className="stg-tile" title={f?.path}>
            <span>{label}</span>
            <b>{f ? formatBytes(f.bytes) : 'n/a'}</b>
            <em>{f ? `${f.files} file${f.files === 1 ? '' : 's'}` : 'not readable'}</em>
          </div>
        ))}
      </div>
      <StorageMaintenance onChanged={reload} />
    </section>
  );
}
