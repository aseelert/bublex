import { useEffect, useMemo, useState } from 'react';
import { X, Search } from 'lucide-react';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { getOpportunities, updateOpportunity, type Opportunity } from '../../services/api/opportunities.api';
import { detectLinkType, getLinkIcon, getLinkTypeName, type LinkType } from '../../utils/ui/linkIcons';

interface Props {
  accountId: number;
  noteId: number;
  onClose: () => void;
  /** Called after at least one link was assigned. */
  onAssigned: () => void;
}

/** Group order: Salesforce first, then the common storage/collab tools, "other" last. */
const TYPE_ORDER: LinkType[] = ['salesforce', 'box', 'sharepoint', 'mural', 'monday', 'sizing', 'internal', 'other'];

/** Pick existing links of the account (grouped by type) and assign them to a note. */
export default function ExistingLinksModal({ accountId, noteId, onClose, onAssigned }: Props) {
  useEscapeClose(onClose);
  const [items, setItems] = useState<Opportunity[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    getOpportunities({ account_id: accountId })
      .then(d => setItems(d.filter(o => !o.archived && !(o.note_ids ?? []).includes(noteId))))
      .catch(() => { setItems([]); setError('Could not load links.'); });
  }, [accountId, noteId]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const by = new Map<LinkType, Opportunity[]>();
    for (const o of items ?? []) {
      if (q && !`${o.title} ${o.link}`.toLowerCase().includes(q)) continue;
      const t = detectLinkType(o.link);
      by.set(t, [...(by.get(t) ?? []), o]);
    }
    return TYPE_ORDER.filter(t => by.has(t)).map(t => ({ type: t, rows: by.get(t)! }));
  }, [items, query]);

  const toggle = (id: number) => setPicked(prev => {
    const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n;
  });

  const assign = async () => {
    setBusy(true); setError('');
    const failed: number[] = [];
    for (const id of picked) {
      const o = items?.find(x => x.id === id);
      if (!o) continue;
      try { await updateOpportunity(id, { note_ids: [...(o.note_ids ?? []), noteId] }); } catch { failed.push(id); }
    }
    setBusy(false);
    if (picked.size > failed.length) onAssigned();
    if (failed.length) { setPicked(new Set(failed)); setError(`${failed.length} link(s) could not be assigned.`); }
    else onClose();
  };

  return (
    <div role="presentation" className="modal-backdrop" onClick={onClose}>
      <div role="presentation" className="modal-content max-w-lg" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 mb-3">
          <h3 className="text-xl font-semibold text-apple-gray-900">Assign existing links</h3>
          <button onClick={onClose} className="p-2 hover:bg-apple-gray-100 rounded-lg" aria-label="Close">
            <X className="w-5 h-5 text-apple-gray-600" />
          </button>
        </div>
        <div className="relative mb-3">
          <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-apple-gray-500" />
          <input className="input w-full pl-8" autoFocus placeholder="Filter by title or URL…" value={query} onChange={e => setQuery(e.target.value)} />
        </div>
        <div className="overflow-y-auto" style={{ maxHeight: '50vh' }}>
          {items === null ? <p className="text-sm text-apple-gray-600">Loading…</p>
            : groups.length === 0 ? <p className="text-sm text-apple-gray-600">No unassigned links for this account.</p>
            : groups.map(g => (
              <div key={g.type} className="mb-3">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-apple-gray-600 mb-1">
                  {getLinkIcon(g.type, 'w-4 h-4')}{getLinkTypeName(g.type)}
                  <span className="font-normal">({g.rows.length})</span>
                </div>
                {g.rows.map(o => (
                  <label key={o.id} className="flex items-start gap-2 px-2 py-1.5 rounded-lg hover:bg-apple-gray-100 cursor-pointer">
                    <input type="checkbox" className="mt-1" checked={picked.has(o.id)} onChange={() => toggle(o.id)} />
                    <span className="min-w-0">
                      <span className="block text-sm text-apple-gray-900 truncate">{o.title}</span>
                      <span className="block text-xs text-apple-gray-500 truncate">{o.link}</span>
                    </span>
                  </label>
                ))}
              </div>
            ))}
        </div>
        {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
        <div className="flex justify-end gap-3 mt-4">
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={picked.size === 0 || busy} onClick={assign}>
            {busy ? 'Assigning…' : `Assign${picked.size ? ` (${picked.size})` : ''}`}
          </button>
        </div>
      </div>
    </div>
  );
}
