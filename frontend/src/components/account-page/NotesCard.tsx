import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Archive, ArrowUpRight, FileText, Lock, RefreshCw } from 'lucide-react';
import { getAccountNotes } from '../../services/api';
import { useAgentDataChanged } from '../../utils/agent/dataChanged';
import type { Account, Note } from '../../types';
import { Avatar } from '../activities/PersonAvatar';
import { Card, EmptyState, SearchField, buttonPrimary, firstPage, isBubbleLayout } from './ui';

const FIRST_PAGE = 12;
const NEXT_PAGE = 25;
const ROW = 'w-full text-left flex items-center gap-3 py-2.5 hover:bg-apple-gray-50 -mx-2 px-2 rounded-lg';

const formatDate = (value?: string) =>
  value ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

interface NotesCardProps {
  account: Account;
  /** Inside the workspace: select the note there. Without it the rows link to the workspace. */
  onOpenNote?: (note: Note) => void;
}

/**
 * Notes of the account, newest first. Pages and search run on the server because an
 * account can hold hundreds of notes and each one carries its full text.
 */
export default function NotesCard({ account, onOpenNote }: NotesCardProps) {
  const [rows, setRows] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState(false);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [reload, setReload] = useState(0);
  const requestId = useRef(0);
  const first = firstPage(FIRST_PAGE);
  useAgentDataChanged(({ kinds, accountIds }) => {
    if (kinds.includes('note') && (!accountIds.length || accountIds.includes(account.id))) setReload((n) => n + 1);
  });

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  const fetchPage = (skip: number, limit: number) =>
    getAccountNotes(account.id, {
      skip,
      limit,
      sort: 'updated',
      archived: includeArchived ? undefined : false,
      search: debounced || undefined,
    });

  // First page again whenever the account, the search or the archive switch changes.
  useEffect(() => {
    const id = ++requestId.current;
    setLoading(true);
    setError(false);
    fetchPage(0, first)
      .then((page) => {
        if (id !== requestId.current) return;
        setRows(page);
        setHasMore(page.length === first);
      })
      .catch((e) => {
        console.error('Failed to load notes', e);
        if (id === requestId.current) setError(true);
      })
      .finally(() => {
        if (id === requestId.current) setLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account.id, debounced, includeArchived, reload]);

  const loadMore = async () => {
    const id = requestId.current;
    setLoadingMore(true);
    try {
      const page = await fetchPage(rows.length, NEXT_PAGE);
      if (id !== requestId.current) return;
      setRows((prev) => [...prev, ...page.filter((n) => !prev.some((p) => p.id === n.id))]);
      setHasMore(page.length === NEXT_PAGE);
    } catch (e) {
      console.error('Failed to load more notes', e);
      setError(true);
    } finally {
      setLoadingMore(false);
    }
  };

  const rowContent = (note: Note): ReactNode => (
    <>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          {note.is_sensitive && <Lock className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />}
          {note.is_archived && <Archive className="w-3.5 h-3.5 text-apple-gray-400 flex-shrink-0" />}
          <span className={`text-sm font-medium truncate ${note.is_archived ? 'text-apple-gray-500' : 'text-apple-gray-900'}`}>{note.title}</span>
        </div>
        <div className="text-xs text-apple-gray-500">
          {formatDate(note.updated_at || note.created_at)} · {note.meeting_type}
        </div>
      </div>
      <div className="flex -space-x-1.5">
        {(note.assigned_persons ?? []).slice(0, 3).map((p) => <Avatar key={p.id} name={p.name} size="xs" className="ring-2 ring-surface" />)}
      </div>
    </>
  );

  const total = account.notes_count ?? 0;

  return (
    <Card
      id="notes"
      title="Notes"
      icon={<FileText className="w-4 h-4" />}
      count={total}
      action={
        onOpenNote ? undefined : (
          <Link to={`/?account=${account.id}`} className={buttonPrimary}>
            Open in workspace <ArrowUpRight className="w-4 h-4" />
          </Link>
        )
      }
    >
      {(total > 0 || !!query || includeArchived || !isBubbleLayout()) && <div className="flex flex-wrap items-center gap-3 mb-3">
        {(total > 8 || query) && <SearchField value={query} onChange={setQuery} placeholder={`Search ${total} notes…`} className="flex-1 min-w-[12rem]" />}
        <label className="inline-flex items-center gap-1.5 text-xs text-apple-gray-500 cursor-pointer select-none">
          <input type="checkbox" checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} className="rounded border-apple-gray-300" />
          Include archived
        </label>
      </div>}

      {loading ? (
        <div className="flex items-center justify-center py-8 text-apple-gray-400"><RefreshCw className="w-5 h-5 animate-spin" /></div>
      ) : error && rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-error-dark">Could not load the notes.</p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<FileText className="w-8 h-8" />}
          text={debounced ? `No note matches “${debounced}”` : 'No notes yet'}
          hint={debounced ? undefined : 'Use “New” in the notes list to write the first one.'}
        />
      ) : (
        <>
          <ul className="divide-y divide-apple-gray-100 -my-2">
            {rows.map((note) => (
              <li key={note.id}>
                {onOpenNote ? (
                  <button onClick={() => onOpenNote(note)} className={ROW}>{rowContent(note)}</button>
                ) : (
                  <Link to={`/?account=${account.id}&note=${note.id}`} className={ROW}>{rowContent(note)}</Link>
                )}
              </li>
            ))}
          </ul>
          {hasMore && (
            <div className="pt-3">
              <button onClick={loadMore} disabled={loadingMore} className="text-sm font-medium text-primary hover:underline disabled:opacity-50">
                {loadingMore ? 'Loading…' : isBubbleLayout() ? `Show more (${Math.max(total - rows.length, 0) || NEXT_PAGE})` : `Load ${NEXT_PAGE} more`}
              </button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
