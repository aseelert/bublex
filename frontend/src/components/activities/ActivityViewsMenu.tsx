import { useEffect, useRef, useState } from 'react';
import { Bookmark, Check, Trash2 } from 'lucide-react';
import { useSavedViews } from '../../hooks/useSavedViews';
import type { SavedView } from '../../services/api/saved-views.api';
import { useEscapeClose } from '../../hooks/useDialogClose';

interface ActivityViewsMenuProps {
  /** Stored filters of the current page state (empty object when nothing is set). */
  current: Record<string, unknown>;
  onApply: (view: SavedView) => void;
}

/** "Views" button: apply a saved view of scope `activities`, or save the current filters, grouping and sort. */
function ActivityViewsMenu({ current, onApply }: ActivityViewsMenuProps) {
  const { views, error, create, remove } = useSavedViews('activities');
  const [open, setOpen] = useState(false);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEscapeClose(() => setOpen(false), open);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (await create(trimmed, current)) { setName(''); setNaming(false); }
  };

  return (
    <div className="act-views" ref={box}>
      <button type="button" className="act-chip-clear act-views-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Bookmark className="w-3.5 h-3.5" /> Save view{views.length > 0 ? ` (${views.length})` : ''}
      </button>
      {open && (
        <div className="act-views-pop" role="menu">
          {views.length === 0 && <p className="act-views-empty">No saved views yet.</p>}
          {views.map((v) => (
            <div key={v.id} className="act-views-row">
              <button type="button" role="menuitem" onClick={() => { onApply(v); setOpen(false); }}><Check className="w-3 h-3 opacity-0" />{v.name}</button>
              <button type="button" aria-label={`Delete view ${v.name}`} onClick={() => void remove(v.id)}><Trash2 className="w-3 h-3" /></button>
            </div>
          ))}
          {naming ? (
            <form className="act-views-name" onSubmit={(e) => { e.preventDefault(); void save(); }}>
              <input autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Name of the view" aria-label="Name of the view" />
              <button type="submit" disabled={!name.trim()}>Save</button>
            </form>
          ) : (
            <button type="button" className="act-views-new" onClick={() => setNaming(true)}>Save current as view...</button>
          )}
          {error && <p className="act-views-err">{error}</p>}
        </div>
      )}
    </div>
  );
}

export default ActivityViewsMenu;
