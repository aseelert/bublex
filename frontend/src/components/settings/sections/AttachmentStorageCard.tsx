import { useCallback, useEffect, useRef, useState } from 'react';
import { FolderOpen, Paperclip } from 'lucide-react';
import AiBubbles from '../../common/AiBubbles';
import { DirectoryPicker } from '../../common/DirectoryPicker';
import {
  getAttachmentStorage, isMoveActive, moveAttachments, updateAttachmentStorage,
  type AttachmentStorageMode, type AttachmentStorageStatus, type MoveDirection,
} from '../../../services/api/attachment-storage.api';
import { getErrorMessage } from '../../../utils/errorHandler';
import { formatBytes } from '../../../utils/storage/storageStats';
import { movePercent, moveSummary } from '../../../utils/storage/attachmentMove';
import { confirmDialog } from '../../common/confirmDialog';
import { useUnsavedInput } from '../../../hooks/useUnsavedInput';

/**
 * Settings, Backup: keep attachments inside the database (default) or as files in a folder. New uploads follow
 * the choice; existing ones move only when the user asks. A move takes a database backup first and can be repeated.
 */
export function AttachmentStorageCard() {
  const [status, setStatus] = useState<AttachmentStorageStatus | null>(null);
  const [folder, setFolder] = useState('');
  useUnsavedInput(!!status && folder !== status.folder);
  const [picker, setPicker] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const s = await getAttachmentStorage();
      setStatus(s);
      setFolder((f) => f || s.folder);
      return s;
    } catch (e) {
      setMessage({ ok: false, text: getErrorMessage(e) });
      return null;
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const moving = isMoveActive(status?.move);
  useEffect(() => {
    if (!moving) return undefined;
    timer.current = window.setInterval(() => { void load(); }, 1000);
    return () => { if (timer.current) window.clearInterval(timer.current); };
  }, [moving, load]);

  const apply = async (body: { storage?: AttachmentStorageMode; folder?: string }) => {
    setBusy(true);
    setMessage(null);
    try {
      const s = await updateAttachmentStorage(body);
      setStatus(s);
      setFolder(s.folder);
      setMessage({ ok: true, text: 'Saved. New attachments are stored ' + (s.mode === 'folder' ? 'in the folder.' : 'in the database.') });
    } catch (e) {
      setMessage({ ok: false, text: getErrorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const move = async (direction: MoveDirection) => {
    const text = direction === 'to_folder'
      ? 'Move all attachments that are in the database into the folder? A database backup is taken first. The database file only gets smaller after Compact database.'
      : 'Move all attachments from the folder back into the database? A database backup is taken first.';
    if (!(await confirmDialog({ title: 'Move attachments?', message: text, confirmLabel: 'Move' }))) return;
    setBusy(true);
    setMessage(null);
    try {
      await moveAttachments(direction);
      await load();
    } catch (e) {
      setMessage({ ok: false, text: getErrorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  if (!status) return <div className="stg-card"><AiBubbles variant="field" label="Reading attachment storage" /></div>;
  const m = status.move;
  const locked = status.in_folder > 0;

  return (
    <section className="stg-card" aria-label="Attachment storage">
      <header className="stg-head">
        <span className="stg-ico"><Paperclip className="w-4 h-4" /></span>
        <h3 id="sc-attachment-storage">Attachment storage</h3>
        <span className="stg-sub">{status.in_database} in the database ({formatBytes(status.in_database_bytes)}), {status.in_folder} in the folder ({formatBytes(status.in_folder_bytes)})</span>
      </header>

      <div className="stg-row" role="radiogroup" aria-label="Store attachments">
        {(['database', 'folder'] as const).map((mode) => (
          <label key={mode} className="stg-radio">
            <input type="radio" name="attachment-storage" checked={status.mode === mode} disabled={busy || moving} onChange={() => apply({ storage: mode, folder: mode === 'folder' ? folder : undefined })} />
            {mode === 'database' ? 'Inside the database (today)' : 'In a folder'}
          </label>
        ))}
      </div>
      <p className="stg-sub">New uploads follow this choice. Existing attachments stay where they are until you move them. Reading works for both.</p>

      <div className="stg-row">
        <input className="stg-input" type="text" value={folder} onChange={(e) => setFolder(e.target.value)} aria-label="Attachment folder" disabled={locked || moving} placeholder="<database folder>/files" />
        <button type="button" className="stg-btn" disabled={locked || moving} onClick={() => setPicker(true)}><FolderOpen className="w-3.5 h-3.5" /> Browse</button>
        <button type="button" className="stg-btn" disabled={busy || moving || locked || folder === status.folder} onClick={() => apply({ folder })}>Use this folder</button>
      </div>
      {locked && <p className="stg-sub">The folder cannot be changed while attachments are stored in it. Move them back into the database first.</p>}

      <div className="stg-row">
        <button type="button" className="stg-btn stg-btn-pri" disabled={busy || moving || status.in_database === 0} onClick={() => move('to_folder')}>Move existing attachments to the folder</button>
        <button type="button" className="stg-btn" disabled={busy || moving || status.in_folder === 0} onClick={() => move('to_database')}>Move them back into the database</button>
      </div>

      {m.state !== 'idle' && (
        <div className="stg-progress" aria-live="polite">
          {moving && <AiBubbles variant="dots" label="Moving attachments" />}
          <div className="stg-bar" role="progressbar" aria-valuenow={movePercent(m)} aria-valuemin={0} aria-valuemax={100}>
            <i className="stg-seg stg-seg-tables" style={{ flexBasis: `${movePercent(m)}%` }} />
          </div>
          <p className="stg-sub">{moveSummary(m)}{m.backup ? ` Backup: ${m.backup}` : ''}</p>
          {(m.errors ?? []).length > 0 && (
            <ul className="stg-hints">{m.errors!.map((er) => <li key={er.id}>{er.id}: {er.error}</li>)}</ul>
          )}
        </div>
      )}
      {status.missing_files > 0 && <p className="stg-hints">{status.missing_files} attachment file(s) are missing in the folder. Restore the folder from a backup.</p>}
      {message && <p className={message.ok ? 'stg-sub' : 'stg-err-text'}>{message.text}</p>}

      {picker && (
        <DirectoryPicker currentPath={folder || status.folder} title="Select attachment folder" showFiles={false}
          onSelect={(p) => { setFolder(p); setPicker(false); }} onClose={() => setPicker(false)} />
      )}
    </section>
  );
}
