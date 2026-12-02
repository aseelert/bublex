import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowUpRight, BookOpen, Search } from 'lucide-react';
import EnhancedMarkdown from '../common/EnhancedMarkdown';
import { getPersonalSources, getWikiPage, getWikiPages, syncPersonalSources, type PersonalSourcesStatus, type WikiPage as WikiPageData, type WikiPageRef } from '../../services/api';
import { useLayoutContext } from '../../contexts/LayoutContext';
import WikiBubble from './WikiBubble';
import { usePersonalSourcesEnabled } from './usePersonalSourcesEnabled';
import PersonalSourcesLayout from './PersonalSourcesLayout';
import { card, errorText, isPlainLeftClick, plural, wikiHref } from './shared';

/** Sidebar order and labels for page types (frontmatter type or folder); unknown types come last. */
const TYPES: [string, string][] = [
  ['account', 'Accounts'], ['person', 'People'], ['session', 'Sessions'], ['series', 'Series'], ['theme', 'Themes'],
  ['org-unit', 'Org units'], ['analysis', 'Analyses'], ['source', 'Sources'], ['page', 'Pages'],
];

/** Pages grouped by type in sidebar order. */
export function groupPages(pages: WikiPageRef[]): { type: string; label: string; pages: WikiPageRef[] }[] {
  const by: Record<string, WikiPageRef[]> = {};
  for (const p of pages) (by[p.type] ||= []).push(p);
  const known = TYPES.filter(([t]) => by[t]).map(([t, label]) => ({ type: t, label, pages: by[t] }));
  const rest = Object.keys(by).filter((t) => !TYPES.some(([k]) => k === t)).sort()
    .map((t) => ({ type: t, label: t.charAt(0).toUpperCase() + t.slice(1), pages: by[t] }));
  return [...known, ...rest].map((g) => ({ ...g, pages: [...g.pages].sort((a, b) => a.title.localeCompare(b.title)) }));
}

/** The wiki page to show when none is chosen: the index, else the standing analysis, else the first page. */
export function homeSlug(pages: WikiPageRef[]): string | null {
  return (pages.find((p) => p.slug === 'index') ?? pages.find((p) => p.slug === 'analysis') ?? pages[0])?.slug ?? null;
}

/**
 * The in-app route for a click on a wiki link in rendered markdown, or null to let the browser handle it
 * (other links, and modified or middle clicks that open a new tab or window).
 */
export function wikiLinkTarget(
  href: string | null | undefined,
  e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean },
): string | null {
  return href?.startsWith('/wiki/') && isPlainLeftClick(e) ? href : null;
}

export default function WikiPage() {
  const enabled = usePersonalSourcesEnabled();
  const { slug } = useParams<{ slug?: string }>();
  const navigate = useNavigate();
  const [all, setAll] = useState<WikiPageRef[] | null>(null);
  const [found, setFound] = useState(true);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<WikiPageRef[] | null>(null);
  const [page, setPage] = useState<WikiPageData | null>(null);
  const [error, setError] = useState('');
  const main = useRef<HTMLDivElement>(null);
  const { layout } = useLayoutContext();
  const bubble = layout === 'bubble';
  const [status, setStatus] = useState<PersonalSourcesStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState('');
  const [reload, setReload] = useState(0);

  // Each effect ignores responses that arrive after it was superseded (new query, new page) or the page closed.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    getWikiPages()
      .then((r) => { if (!cancelled) { setAll(r.pages); setFound(r.found); } })
      .catch(() => { if (!cancelled) setError('Could not read the wiki.'); });
    return () => { cancelled = true; };
  }, [enabled, reload]);

  // Counts and the last sync time for the overview tiles (Bubble only).
  useEffect(() => {
    if (!enabled || !bubble) return;
    let cancelled = false;
    getPersonalSources().then((r) => { if (!cancelled) setStatus(r.status); }).catch(() => {});
    return () => { cancelled = true; };
  }, [enabled, bubble, reload]);

  const syncNow = async () => {
    setSyncing(true);
    setSyncNote('');
    try {
      const r = await syncPersonalSources(false, ['wiki']);
      const n = Object.values(r.created).reduce((a, b) => a + b, 0) + Object.values(r.updated).reduce((a, b) => a + b, 0);
      setSyncNote(n ? `${plural(n, 'change')} synced` : 'Already up to date');
      setReload((x) => x + 1);
    } catch (e) {
      setError(errorText(e, 'The sync did not run.'));
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    if (!enabled || !query.trim()) { setHits(null); return; }
    let cancelled = false;
    const t = window.setTimeout(() => {
      getWikiPages(query)
        .then((r) => { if (!cancelled) setHits(r.pages); })
        .catch(() => { if (!cancelled) setHits([]); });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(t); };
  }, [enabled, query]);

  const current = slug ?? (all ? homeSlug(all) : null);
  useEffect(() => {
    if (!enabled || !current) return;
    let cancelled = false;
    setError('');
    getWikiPage(current)
      .then((p) => { if (!cancelled) { setPage(p); main.current?.scrollTo({ top: 0 }); } })
      .catch(() => { if (!cancelled) { setPage(null); setError(`No wiki page "${current}".`); } });
    return () => { cancelled = true; };
  }, [enabled, current]);

  const groups = useMemo(() => groupPages(hits ?? all ?? []), [hits, all]);

  // Wiki links are plain /wiki/<slug> anchors in the markdown: open them inside the app instead of reloading the page.
  const onContentClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = wikiLinkTarget((e.target as HTMLElement).closest('a')?.getAttribute('href'), e);
    if (target) {
      e.preventDefault();
      navigate(target);
    }
  };

  return (
    <PersonalSourcesLayout>
      {enabled === false && (
        <div className={`${card} max-w-3xl mx-auto mt-8 p-5 text-sm text-apple-gray-700`}>
          The Wiki is part of <span className="font-medium">Personal sources</span>. Switch it on in{' '}
          <Link className="text-primary underline" to="/settings?section=admin">Settings → Admin → Features</Link>.
        </div>
      )}
      {enabled && !bubble && !found && (
        <div className={`${card} max-w-3xl mx-auto mt-8 p-5 text-sm text-apple-gray-700`}>
          No wiki folder is set. Add it in Settings → My sources.
        </div>
      )}
      {enabled && bubble && (
        <WikiBubble found={found} all={all} hits={hits} query={query} setQuery={setQuery} current={current} page={page} error={error}
          status={status} syncing={syncing} syncNote={syncNote} onSync={syncNow} onContentClick={onContentClick} mainRef={main} />
      )}
      {enabled && !bubble && found && (
        <div className="flex-1 flex overflow-hidden">
          <aside className="w-72 shrink-0 border-r border-apple-gray-200 bg-surface flex flex-col">
            <div className="p-3 border-b border-apple-gray-100">
              <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-apple-gray-300 focus-within:ring-2 focus-within:ring-apple-blue-500">
                <Search className="w-4 h-4 text-apple-gray-400" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search wiki…" className="flex-1 text-sm outline-none bg-transparent" aria-label="Search wiki" />
              </label>
            </div>
            <nav className="flex-1 overflow-y-auto p-2 text-sm" aria-label="Wiki pages">
              {hits && hits.length === 0 && <p className="px-3 py-2 text-apple-gray-500">No page matches.</p>}
              {groups.map((g) => (
                <div key={g.type} className="mb-3">
                  <div className="px-3 py-1 text-xs uppercase tracking-wide text-apple-gray-500">{g.label} <span className="text-apple-gray-400">{g.pages.length}</span></div>
                  {g.pages.map((p) => (
                    <Link key={p.slug} to={wikiHref(p.slug)} aria-current={p.slug === current ? 'page' : undefined}
                      className={`block px-3 py-1.5 rounded-md truncate ${p.slug === current ? 'bg-apple-blue-50 text-primary font-medium' : 'text-apple-gray-800 hover:bg-apple-gray-100'}`}
                      title={p.title}>
                      {p.title}
                    </Link>
                  ))}
                </div>
              ))}
            </nav>
          </aside>
          <main ref={main} className="flex-1 overflow-y-auto">
            <div className="max-w-4xl mx-auto px-8 py-6 space-y-5">
              {error && <div className={`${card} p-4 text-sm text-error`} role="alert">{error}</div>}
              {page && (
                <>
                  <div className="flex items-start gap-3">
                    <BookOpen className="w-5 h-5 mt-1 text-apple-gray-400" />
                    <div className="flex-1 min-w-0">
                      <div className="text-xs uppercase tracking-wide text-apple-gray-500">{page.type}</div>
                      <h1 className="text-xl font-semibold text-apple-gray-900">{page.title}</h1>
                    </div>
                    {page.account_id && (
                      <Link to={`/accounts/${page.account_id}`} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover">
                        Open account <ArrowUpRight className="w-4 h-4" />
                      </Link>
                    )}
                  </div>
                  <div className={`${card} p-6`} onClick={onContentClick}>
                    <EnhancedMarkdown content={page.markdown} />
                  </div>
                  {page.backlinks.length > 0 && (
                    <div className={`${card} p-5`}>
                      <h2 className="text-sm font-semibold text-apple-gray-900 mb-2">Linked from</h2>
                      <div className="flex flex-wrap gap-2">
                        {page.backlinks.map((b) => (
                          <Link key={b.slug} to={wikiHref(b.slug)} className="px-2.5 py-1 rounded-full bg-apple-gray-100 text-sm text-apple-gray-800 hover:bg-apple-gray-200">
                            {b.title}
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </main>
        </div>
      )}
    </PersonalSourcesLayout>
  );
}
