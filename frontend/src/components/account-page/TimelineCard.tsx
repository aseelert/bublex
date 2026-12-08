import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight, FileText, History, Lock, Mail, Paperclip, Linkedin, ListChecks, Target } from 'lucide-react';
import { getNote, getTimeline, type TimelineItem, type TimelineType } from '../../services/api';
import { useAgentDataChanged } from '../../utils/agent/dataChanged';
import { groupByMonth, itemLabel } from '../../utils/timeline/timelineGroups';
import type { Account, Note } from '../../types';
import AiBubbles from '../common/AiBubbles';
import { Card, EmptyState, buttonGhost } from './ui';

const PAGE = 30;
const ICON: Record<TimelineType, typeof FileText> = {
  note: FileText, email: Mail, activity: ListChecks, opportunity: Target, file: Paperclip, linkedin: Linkedin,
};
const FILTERS: { type: TimelineType; label: string }[] = [
  { type: 'note', label: 'Notes' }, { type: 'email', label: 'E-mails' }, { type: 'activity', label: 'Activities' },
  { type: 'opportunity', label: 'Opportunities' }, { type: 'file', label: 'Files' }, { type: 'linkedin', label: 'LinkedIn' },
];

const dayText = (value: string | null) =>
  value ? new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' }).replace(/\//g, '.') : '';

interface Props {
  account: Account;
  /** Inside the workspace: select the note there. Without it note rows link to the workspace. */
  onOpenNote?: (note: Note) => void;
  /** Scroll to another block of the account page (activities, opportunities). */
  onOpenSection?: (section: string) => void;
}

/** What happened on the account, newest first, grouped by month. Built on the server from existing data. */
export default function TimelineCard({ account, onOpenNote, onOpenSection }: Props) {
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [total, setTotal] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const [types, setTypes] = useState<TimelineType[]>([]);
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const [reload, setReload] = useState(0);
  const requestId = useRef(0);

  useAgentDataChanged(({ accountIds }) => { if (!accountIds.length || accountIds.includes(account.id)) setReload(n => n + 1); });

  useEffect(() => {
    const id = ++requestId.current;
    setLoading(true);
    setError(false);
    getTimeline('accounts', account.id, { types, limit: PAGE })
      .then(page => {
        if (id !== requestId.current) return;
        setItems(page.items); setTotal(page.total); setCursor(page.next_cursor);
      })
      .catch(() => { if (id === requestId.current) setError(true); })
      .finally(() => { if (id === requestId.current) setLoading(false); });
  }, [account.id, types, reload]);

  const loadMore = useCallback(async () => {
    if (!cursor) return;
    const id = requestId.current;
    setLoadingMore(true);
    try {
      const page = await getTimeline('accounts', account.id, { types, limit: PAGE, cursor });
      if (id !== requestId.current) return;
      setItems(prev => [...prev, ...page.items.filter(n => !prev.some(p => p.key === n.key))]);
      setCursor(page.next_cursor);
    } catch { setError(true); } finally { setLoadingMore(false); }
  }, [account.id, types, cursor]);

  const months = useMemo(() => groupByMonth(items), [items]);
  const toggleType = (t: TimelineType) => setTypes(prev => (prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t]));
  const toggleMonth = (key: string) => setFolded(prev => { const next = new Set(prev); if (!next.delete(key)) next.add(key); return next; });

  const openNote = (item: TimelineItem) => {
    if (onOpenNote && item.note_id) getNote(item.note_id).then(onOpenNote).catch(() => undefined);
  };
  const row = (item: TimelineItem) => {
    const Icon = ICON[item.type];
    const content = (
      <>
        <span className="bx-tl-ic" data-type={item.type}><Icon className="w-3.5 h-3.5" /></span>
        <span className="bx-tl-main">
          <span className="bx-tl-title">{item.title}</span>
          <span className="bx-tl-sub">{itemLabel(item)}{item.detail ? ` · ${item.detail}` : ''}</span>
        </span>
        <span className="bx-tl-date">{dayText(item.date)}</span>
      </>
    );
    if (item.note_id && !onOpenNote) return <Link to={`/?account=${account.id}&note=${item.note_id}`} className="bx-tl-row">{content}</Link>;
    if (item.note_id) return <button type="button" className="bx-tl-row" onClick={() => openNote(item)}>{content}</button>;
    const section = item.type === 'activity' ? 'activities' : item.type === 'opportunity' ? 'opportunities' : null;
    if (section && onOpenSection) return <button type="button" className="bx-tl-row" onClick={() => onOpenSection(section)}>{content}</button>;
    return <div className="bx-tl-row is-static">{content}</div>;
  };

  return (
    <Card id="timeline" title="Timeline" icon={<History className="w-4 h-4" />} count={loading ? undefined : total}>
      <div className="bx-tl-chips" role="group" aria-label="Filter the timeline by type">
        {FILTERS.map(f => (
          <button key={f.type} type="button" aria-pressed={types.includes(f.type)} onClick={() => toggleType(f.type)}
                  className={`bx-tl-chip${types.includes(f.type) ? ' is-on' : ''}`}>{f.label}</button>
        ))}
        {types.length > 0 && <button type="button" className="bx-tl-chip is-clear" onClick={() => setTypes([])}>Clear</button>}
      </div>
      {loading ? (
        <AiBubbles variant="field" label="Loading the timeline…" />
      ) : error && items.length === 0 ? (
        <p className="py-6 text-center text-sm text-error-dark">Could not load the timeline.</p>
      ) : items.length === 0 ? (
        <EmptyState icon={<History className="w-8 h-8" />} text={types.length ? 'Nothing of this kind yet' : 'Nothing has happened here yet'}
                    hint="Notes, activities, opportunities, files and LinkedIn messages show up here." />
      ) : (
        <>
          {months.map(m => {
            const isFolded = folded.has(m.key);
            return (
              <section key={m.key} className="bx-tl-month" aria-label={m.label}>
                <button type="button" className="bx-tl-mh" aria-expanded={!isFolded} onClick={() => toggleMonth(m.key)}>
                  {isFolded ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  <b>{m.label}</b><span>{m.items.length}</span>
                </button>
                {!isFolded && <ul>{m.items.map(item => <li key={item.key}>{row(item)}</li>)}</ul>}
              </section>
            );
          })}
          {cursor && (
            <div className="mt-3 flex justify-center">
              <button type="button" className={buttonGhost} onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? <AiBubbles variant="dots" /> : `Show more (${Math.max(total - items.length, 0)})`}
              </button>
            </div>
          )}
        </>
      )}
      <p className="sr-only"><Lock className="w-3 h-3" /> Sensitive notes show their title only.</p>
    </Card>
  );
}
