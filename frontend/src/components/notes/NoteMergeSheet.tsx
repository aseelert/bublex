/**
 * Merge notes: choose the main note, the title and what happens to the originals, see the merged text
 * (dry run of POST /api/notes/merge), then merge. Opened from the notes list (several notes selected) and
 * from a note's ... menu ("Merge with...", which also shows a picker of the account's other notes).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, GitMerge, Trash2, X, Layers } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { getAllAccountNotes, mergeNotes, previewMergeNotes, type MergeNotesPreview, type MergeNotesResult } from '../../services/api';
import { useEscapeClose } from '../../hooks/useDialogClose';
import AiBubbles from '../common/AiBubbles';
import { showToast } from '../common/Toast';
import type { Note } from '../../types';
import {
  MERGE_MAX, canMerge, defaultMergeTarget, deleteConfirmed, germanDate, mergeToast, movedParts, orderForMerge,
  type MergeOriginals,
} from '../../utils/noteMerge';

interface Props {
  /** The notes to merge (at least the first one when `pickFromAccountId` is set). */
  notes: Note[];
  /** "Merge with...": also list the other notes of this account to pick from. */
  pickFromAccountId?: number;
  onClose: () => void;
  onMerged: (result: MergeNotesResult) => void;
}

const ORIGINAL_CHOICES: Array<{ key: MergeOriginals; label: string; hint: string }> = [
  { key: 'archive', label: 'Archive', hint: 'You can restore them from the archived notes.' },
  { key: 'keep', label: 'Keep', hint: 'Leave the originals as they are.' },
  { key: 'delete', label: 'Delete permanently', hint: 'Removed for good, with their versions. This cannot be undone.' },
];

export default function NoteMergeSheet({ notes, pickFromAccountId, onClose, onMerged }: Props) {
  const [pool, setPool] = useState<Note[]>(notes);
  const [ids, setIds] = useState<number[]>(() => notes.map(n => n.id));
  const [targetId, setTargetId] = useState<number | null>(() => defaultMergeTarget(notes));
  const [targetTouched, setTargetTouched] = useState(false);
  const [title, setTitle] = useState('');
  const [titleTouched, setTitleTouched] = useState(false);
  const [originals, setOriginals] = useState<MergeOriginals>('archive');
  const [typed, setTyped] = useState('');
  const [preview, setPreview] = useState<MergeNotesPreview | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const seq = useRef(0);

  useEscapeClose(onClose);

  // Picker ("Merge with..."): the account's other notes (not archived)
  useEffect(() => {
    if (!pickFromAccountId) return;
    let live = true;
    getAllAccountNotes(pickFromAccountId, { archived: false })
      .then(all => { if (live) setPool(prev => [...prev, ...all.filter(n => !prev.some(p => p.id === n.id))]); })
      .catch(() => { if (live) setError('Could not load the notes of this account.'); });
    return () => { live = false; };
  }, [pickFromAccountId]);

  const selected = useMemo(() => orderForMerge(pool.filter(n => ids.includes(n.id))), [pool, ids]);
  const fixedId = pickFromAccountId ? notes[0]?.id : undefined;

  // The newest selected note is the default main note until the user picks one.
  useEffect(() => {
    if (!targetTouched || !ids.includes(targetId ?? -1)) setTargetId(defaultMergeTarget(selected));
  }, [selected, targetTouched, targetId, ids]);

  const target = selected.find(n => n.id === targetId) ?? null;
  useEffect(() => { if (!titleTouched) setTitle(target?.title ?? ''); }, [target?.id, target?.title, titleTouched]);

  // Preview of the merged text and what moves (dry run, nothing is written)
  useEffect(() => {
    if (!canMerge(ids.length) || targetId == null) { setPreview(null); setPreviewError(''); return; }
    const mine = ++seq.current;
    setLoadingPreview(true);
    const t = window.setTimeout(() => {
      previewMergeNotes({ note_ids: ids, target_id: targetId, title: title.trim() || undefined, originals })
        .then(p => { if (mine === seq.current) { setPreview(p); setPreviewError(''); } })
        .catch(e => { if (mine === seq.current) { setPreview(null); setPreviewError(e?.response?.data?.detail || 'Could not preview the merge.'); } })
        .finally(() => { if (mine === seq.current) setLoadingPreview(false); });
    }, 250);
    return () => window.clearTimeout(t);
  }, [ids, targetId, title, originals]);

  const toggle = (id: number) => setIds(cur => cur.includes(id) ? cur.filter(x => x !== id) : cur.length < MERGE_MAX ? [...cur, id] : cur);
  const ready = canMerge(ids.length) && targetId != null && !previewError && (originals !== 'delete' || deleteConfirmed(typed));

  const doMerge = async () => {
    if (!ready || targetId == null) return;
    setBusy(true); setError('');
    try {
      const result = await mergeNotes({ note_ids: ids, target_id: targetId, title: title.trim() || undefined, originals });
      showToast(mergeToast(ids.length, originals), 'success', 7000);
      onMerged(result);
    } catch (e: any) {
      setError(e?.response?.data?.detail || 'The merge failed. Nothing was changed.');
      setBusy(false);
    }
  };

  const moved = preview ? movedParts(preview.moved) : [];

  return (
    <div role="presentation" className="modal-backdrop" onClick={onClose}>
      <div className="modal-content nms" role="dialog" aria-label="Merge notes" onClick={e => e.stopPropagation()}>
        <div className="nms-head">
          <div>
            <h3><GitMerge className="w-5 h-5" /> {ids.length >= 2 ? `Merge ${ids.length} notes` : 'Merge notes'}</h3>
            <p>Everything ends up in one note. The main note keeps its text on top, the others follow as sections.</p>
          </div>
          <button type="button" className="alc-x" onClick={onClose} aria-label="Close"><X className="w-5 h-5" /></button>
        </div>

        <div className="nms-grid">
          <div className="nms-col">
            <h4>Main note</h4>
            <div className="nms-list" role="radiogroup" aria-label="Main note">
              {(pickFromAccountId ? orderForMerge(pool) : selected).map(n => {
                const on = ids.includes(n.id);
                return (
                  <label key={n.id} className={`nms-row${on ? ' is-on' : ''}${targetId === n.id ? ' is-main' : ''}`}>
                    {pickFromAccountId && (
                      <input type="checkbox" checked={on} disabled={n.id === fixedId} onChange={() => toggle(n.id)} aria-label={`Include ${n.title}`} />
                    )}
                    <span className="nms-t">{n.title}{n.is_sensitive && <em className="nms-sens">sensitive</em>}</span>
                    <span className="nms-d">{germanDate(n.due_date || n.created_at)}</span>
                    <input type="radio" name="nms-main" checked={targetId === n.id} disabled={!on}
                      onChange={() => { setTargetId(n.id); setTargetTouched(true); }} aria-label={`Use ${n.title} as main note`} />
                  </label>
                );
              })}
            </div>

            <h4>Title</h4>
            <input className="nms-input" value={title} onChange={e => { setTitle(e.target.value); setTitleTouched(true); }} maxLength={500} aria-label="Title of the merged note" />

            <h4>What happens to the originals</h4>
            <div className="nms-orig" role="radiogroup" aria-label="Originals">
              {ORIGINAL_CHOICES.map(c => (
                <label key={c.key} className={`nms-opt${originals === c.key ? ' is-on' : ''}${c.key === 'delete' ? ' is-danger' : ''}`}>
                  <input type="radio" name="nms-orig" checked={originals === c.key} onChange={() => setOriginals(c.key)} />
                  <span><b>{c.key === 'archive' && <Archive className="w-3.5 h-3.5" />}{c.key === 'delete' && <Trash2 className="w-3.5 h-3.5" />}{c.label}</b><small>{c.hint}</small></span>
                </label>
              ))}
            </div>
            {originals === 'delete' && (
              <div className="alc-confirm">
                <label htmlFor="nms-del">Type <b>delete</b> to confirm</label>
                <input id="nms-del" className="nms-input" value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" />
              </div>
            )}
          </div>

          <div className="nms-col">
            <h4>Moves to the merged note</h4>
            <div className="nms-moved" aria-live="polite">
              {moved.length > 0 ? moved.map(m => <span key={m.label} className="nms-chip"><b>{m.count}</b> {m.label}</span>)
                : <span className="nms-none">{loadingPreview ? <AiBubbles label="Counting" /> : 'No files, activities or links to move.'}</span>}
            </div>
            <h4>Preview {loadingPreview && preview && <AiBubbles label="Updating" />}</h4>
            <div className="nms-preview" data-testid="merge-preview">
              {previewError ? <p className="alc-msg alc-msg-err" role="alert">{previewError}</p>
                : !canMerge(ids.length) ? <p className="nms-none">Select at least two notes.</p>
                : preview ? <div className="prose-note"><ReactMarkdown remarkPlugins={[remarkGfm]}>{preview.content}</ReactMarkdown></div>
                : <AiBubbles variant="field" label="Building the preview…" />}
            </div>
          </div>
        </div>

        {pickFromAccountId && pool.length <= notes.length && !error && <AiBubbles variant="field" label="Loading the notes of this account…" />}
        {error && <div className="alc-msg alc-msg-err" role="alert">{error}</div>}
        <div className="nms-foot">
          <span className="nms-hint"><Layers className="w-3.5 h-3.5" /> The text of the main note before the merge stays in its version history.</span>
          <button type="button" className="alc-btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className={`alc-btn ${originals === 'delete' ? 'alc-btn-red' : 'alc-btn-pri'}`} onClick={() => void doMerge()} disabled={!ready || busy}>
            <GitMerge className="w-4 h-4" /> {busy ? <AiBubbles label="Merging" /> : ids.length >= 2 ? `Merge ${ids.length} notes` : 'Merge'}
          </button>
        </div>
      </div>
    </div>
  );
}
