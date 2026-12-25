import { useEffect, useMemo, useState } from 'react';
import { Presentation } from 'lucide-react';
import { createReviewDeck, getReviewDeck, type DeckContent, type DeckInclude } from '../../services/api';
import { getErrorMessage } from '../../utils/errorHandler';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import { saveBlob } from '../account-export/download';
import AiBubbles from '../common/AiBubbles';
import { showToast } from '../common/Toast';
import ConnectionDialog, { fieldClass } from './ConnectionDialog';

const EXTRAS: Array<{ key: DeckInclude; label: string }> = [
  { key: 'internal_notes', label: 'Internal notes' },
  { key: 'goals', label: 'Achieved goals' },
  { key: 'stages', label: 'Stages of opportunities' },
  { key: 'amounts', label: 'Amounts of opportunities' },
];

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Make a PowerPoint file for a customer review: pick the period, check every line, take lines out, save. */
export default function ReviewDeckDialog({ accountId, onClose }: { accountId: number; onClose: () => void }) {
  const [until, setUntil] = useState(() => isoDay(new Date()));
  const [since, setSince] = useState(() => { const d = new Date(); d.setDate(d.getDate() - 90); return isoDay(d); });
  const [include, setInclude] = useState<DeckInclude[]>([]);
  const [content, setContent] = useState<DeckContent | null>(null);
  const [out, setOut] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!since || !until) return;
    const request = new AbortController();
    setContent(null);
    setError(null);
    getReviewDeck(accountId, { since, until, include }, request.signal)
      .then(setContent)
      .catch((e) => { if (!request.signal.aborted) setError(getErrorMessage(e)); });
    return () => request.abort();
  }, [accountId, since, until, include]);

  const kept = useMemo(() => (content?.sections ?? []).flatMap((s) => s.lines.map((l) => l.id)).filter((id) => !out.has(id)), [content, out]);

  const toggle = (ids: string[], on: boolean) => setOut((current) => {
    const next = new Set(current);
    ids.forEach((id) => (on ? next.delete(id) : next.add(id)));
    return next;
  });

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const file = await createReviewDeck(accountId, { since, until, include, keep: kept, title: (title ?? content?.title ?? '').trim() });
      saveBlob(file.blob, file.filename);
      showToast(`Saved ${file.filename}`, 'success');
      onClose();
    } catch (e) {
      setError(getErrorMessage(e));
      setBusy(false);
    }
  };

  return (
    <ConnectionDialog
      title="Review deck"
      hint="A PowerPoint file for a customer review. Sensitive notes are never in it. Untick what the customer should not see."
      icon={<Presentation className="w-5 h-5" />}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={!content || !kept.length || busy}>
            {busy ? 'Making the file…' : `Save PowerPoint (${kept.length} ${kept.length === 1 ? 'line' : 'lines'})`}
          </button>
        </>
      }
    >
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col gap-1 text-xs text-apple-gray-600">From
          <input type="date" className={fieldClass} value={since} max={until} onChange={(e) => setSince(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-apple-gray-600">To
          <input type="date" className={fieldClass} value={until} min={since} onChange={(e) => setUntil(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-apple-gray-600 flex-1 min-w-[200px]">Title
          <input className={`${fieldClass} ${ACCOUNT_NAME_CLASS}`} maxLength={200} value={title ?? content?.title ?? ''} onChange={(e) => setTitle(e.target.value)} />
        </label>
      </div>
      <fieldset className="flex flex-wrap gap-x-5 gap-y-2">
        <legend className="text-xs text-apple-gray-600 mb-1">Also add</legend>
        {EXTRAS.map((x) => (
          <label key={x.key} className="inline-flex items-center gap-2 text-sm text-apple-gray-800">
            <input type="checkbox" checked={include.includes(x.key)}
              onChange={(e) => setInclude(e.target.checked ? [...include, x.key] : include.filter((k) => k !== x.key))} />
            {x.label}
          </label>
        ))}
      </fieldset>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {!content && !error && <AiBubbles variant="field" label="Collecting the lines" />}
      {content && !content.sections.length && <p className="text-sm text-apple-gray-600">Nothing found in this period. Choose an earlier start date.</p>}
      {content?.sections.map((s) => {
        const ids = s.lines.map((l) => l.id);
        const on = ids.filter((id) => !out.has(id)).length;
        return (
          <section key={s.key}>
            <label className="flex items-center gap-2 text-sm font-semibold text-apple-gray-900">
              <input type="checkbox" checked={on === ids.length} ref={(el) => { if (el) el.indeterminate = on > 0 && on < ids.length; }}
                onChange={(e) => toggle(ids, e.target.checked)} />
              {s.title} <span className="font-normal text-apple-gray-500">{on} of {ids.length}</span>
            </label>
            <ul className="mt-1 ml-6 flex flex-col gap-1">
              {s.lines.map((l) => (
                <li key={l.id}>
                  <label className={`flex items-start gap-2 text-sm ${out.has(l.id) ? 'text-apple-gray-400 line-through' : 'text-apple-gray-800'}`}>
                    <input type="checkbox" className="mt-0.5" checked={!out.has(l.id)} onChange={(e) => toggle([l.id], e.target.checked)} />
                    <span className="min-w-0 break-words">{l.text}</span>
                  </label>
                </li>
              ))}
            </ul>
            {s.left_out > 0 && <p className="ml-6 mt-1 text-xs text-apple-gray-500">{s.left_out} more are left out. Choose a shorter period to see them.</p>}
          </section>
        );
      })}
    </ConnectionDialog>
  );
}
