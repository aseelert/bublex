import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Archive, Check, Code2, Copy, Database, FolderOpen, HardDrive, RefreshCw, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getStorageInfo, revealStorage, type StorageInfo, type StorageItem, type StorageTarget } from '../../services/api';
import AiBubbles from './AiBubbles';
import { showToast } from './Toast';
import { dataFolderSource, formatBytes, migrationText, shortPath, stateText, stateTone } from '../../utils/storage/storageInfo';

/**
 * Where does this Bublex keep its data, and can it use it?
 *  - `StoragePanel`: the list (data folder, database, search index, backups, code folder) with state, size,
 *    copy path and Show in Finder. Used inline in Settings → Admin and inside the popover.
 *  - `StorageInfoButton`: a small drive icon next to the credit; its dot is green, amber or red, a click opens the panel.
 */

function Row({ icon, title, item, target, canReveal, children }: {
  icon: React.ReactNode;
  title: string;
  item: StorageItem;
  target: StorageTarget;
  canReveal: boolean;
  children?: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const tone = stateTone(item);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(item.path);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard unavailable: the path stays selectable */
    }
  };
  const reveal = async () => {
    try {
      await revealStorage(target);
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      showToast(typeof detail === 'string' ? detail : 'Could not open the folder.', 'error');
    }
  };
  return (
    <div className="bx-store-row" data-testid={`storage-${target}`}>
      <span className="bx-store-ic" aria-hidden="true">{icon}</span>
      <div className="bx-store-main">
        <div className="bx-store-head">
          <b>{title}</b>
          <span className={`bx-store-state is-${tone}`}><i />{stateText(item)}</span>
        </div>
        <div className="bx-store-path" title={item.path}>{shortPath(item.path)}</div>
        {children && <div className="bx-store-meta">{children}</div>}
      </div>
      <div className="bx-store-actions">
        <button type="button" onClick={copy} aria-label={`Copy the path of ${title}`} title="Copy the full path">
          {copied ? <Check /> : <Copy />}
        </button>
        {canReveal && (
          <button type="button" onClick={reveal} aria-label={`Show ${title} in Finder`} title="Show in Finder">
            <FolderOpen />
          </button>
        )}
      </div>
    </div>
  );
}

export function StoragePanel({ onLoaded }: { onLoaded?: (info: StorageInfo) => void }) {
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await getStorageInfo();
      setInfo(next);
      onLoaded?.(next);
    } catch {
      setError('The storage information could not be loaded.');
    } finally {
      setBusy(false);
    }
  }, [onLoaded]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!info) {
    return error ? <p className="bx-store-error">{error}</p> : <AiBubbles variant="field" label="Looking at the data folders…" />;
  }
  const { database: db, search_index: idx, backups, data_folder: data, code_folder: code } = info;
  return (
    <div className="bx-store" data-testid="storage-panel">
      <div className={`bx-store-summary is-${info.overall}`}>
        <span>
          {info.overall === 'ok' ? 'Everything is in place and writable.' : info.problems.join(' · ')}
          {info.notices.length > 0 && <span className="bx-store-notice">{info.notices.join(' · ')}</span>}
        </span>
        <button type="button" onClick={load} disabled={busy} aria-label="Check again" title="Check again">
          {busy ? <AiBubbles variant="dots" label="Checking" /> : <RefreshCw />}
        </button>
      </div>
      <Row icon={<HardDrive />} title="Data folder" item={data} target="data_folder" canReveal={info.can_reveal}>
        {dataFolderSource(data.source)}
      </Row>
      <Row icon={<Database />} title="Database (SQLite)" item={db} target="database" canReveal={info.can_reveal}>
        {formatBytes(db.size_bytes)} · {db.notes ?? '?'} notes · {db.accounts ?? '?'} accounts · migrations {migrationText(db.migrations)}
        {db.in_data_folder === false && <> · <em>outside the data folder</em></>}
      </Row>
      <Row icon={<Search />} title="Search index (Milvus Lite)" item={idx} target="search_index" canReveal={info.can_reveal}>
        {idx.enabled === false
          ? 'Off: search by meaning is switched off, notes are found by words'
          : <>{formatBytes(idx.size_bytes)} · {idx.indexed_notes ?? '?'} notes indexed{idx.not_indexed_notes ? `, ${idx.not_indexed_notes} waiting or failed` : ''}</>}
      </Row>
      <Row icon={<Archive />} title="Backups" item={backups} target="backups" canReveal={info.can_reveal}>
        {backups.enabled ? 'Daily backup on' : 'Daily backup off'}
        {backups.encrypted ? ', encrypted' : ''} · last backup {backups.last_backup_at ? new Date(backups.last_backup_at).toLocaleString() : 'none yet'}
        {' · '}<Link to="/settings?section=backup">Backup settings</Link>
      </Row>
      <Row icon={<Code2 />} title="Code folder" item={code} target="code_folder" canReveal={info.can_reveal}>
        Version {code.version}{code.git_commit ? ` · ${code.git_commit}` : ''}{code.git_branch ? ` on ${code.git_branch}` : ''}
      </Row>
    </div>
  );
}

export default function StorageInfoButton() {
  const [open, setOpen] = useState(false);
  const [overall, setOverall] = useState<StorageInfo['overall'] | null>(null);
  const [pos, setPos] = useState<{ top: number; right: number }>({ top: 0, right: 0 });
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const onLoaded = useCallback((info: StorageInfo) => setOverall(info.overall), []);

  useEffect(() => {
    // the dot shows the state without opening the panel
    getStorageInfo().then((i) => setOverall(i.overall)).catch(() => setOverall(null));
  }, []);

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    setPos({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (pop.current?.contains(e.target as Node) || btn.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const label = overall === 'ok' ? 'Data storage: all good' : overall ? 'Data storage: needs a look' : 'Data storage';
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="bx-store-btn"
        onClick={() => setOpen((v) => !v)}
        aria-label={label}
        aria-expanded={open}
        title={`${label}. Where your database, search index and backups are`}
      >
        <HardDrive />
        {overall && <span className={`bx-store-dot is-${overall}`} />}
      </button>
      {open && createPortal(
        <div ref={pop} className="bx-store-pop" role="dialog" aria-label="Data storage" style={{ top: pos.top, right: pos.right }}>
          <div className="bx-store-title">Where your data lives</div>
          <StoragePanel onLoaded={onLoaded} />
        </div>,
        document.body,
      )}
    </>
  );
}
