import { useMemo, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { useIsActiveTab } from '../../contexts/PageTabsContext';
import { useHotkey } from '../../hooks/useHotkeys';
import { Link } from 'react-router-dom';
import { BookOpen, Check, RefreshCw, Search, Settings as SettingsIcon } from 'lucide-react';
import type { PersonalSourcesStatus, WikiPage as WikiPageData, WikiPageRef, WikiSearchHit } from '../../services/api';
import { searchTextHtml } from '../../utils/search/searchHighlight';
import { wikiMatchLabel, wikiTerms } from '../../utils/search/wikiHits';
import { formatDateDe } from '../../utils/products/heatmap';
import { getString, setString } from '../../utils/storage';
import AiBubbles from '../common/AiBubbles';
import { plural, wikiHref } from './shared';
import WikiReader, { KIND_ICON } from './WikiReader';
import { KIND_LABEL, KIND_ORDER, classifyPage, countByKind, filterByKind, type WikiKind, type WikiSort } from './wikiIndex';
import { sourcesSettingsLink } from '../../utils/settings/sourcesTabs';

export interface WikiBubbleProps {
  found: boolean;
  all: WikiPageRef[] | null;
  /** Search hits, best first; null without a search. */
  hits: WikiSearchHit[] | null;
  searching?: boolean;
  query: string;
  setQuery: (q: string) => void;
  current: string | null;
  page: WikiPageData | null;
  error: string;
  status: PersonalSourcesStatus | null;
  syncing: boolean;
  syncNote: string;
  onSync: () => void;
  onContentClick: (e: MouseEvent<HTMLDivElement>) => void;
  mainRef: RefObject<HTMLDivElement>;
  /** "Include private" of the Wiki: the notes of personal accounts under "Notes that name it". */
  includePrivate?: boolean;
  onIncludePrivate?: (on: boolean) => void;
}

const EXAMPLE = `---
type: account
---
# Acme Retail

Customer since 2024. See [[Kim Buyer]].`;

/** What the user sees when no wiki folder is set: how to set one and what a page looks like. */
export function WikiEmpty() {
  return (
    <div className="bx-wiki-empty">
      <div className="bx-wiki-empty-ico"><BookOpen className="w-7 h-7" /></div>
      <h2>Your wiki is not connected yet</h2>
      <p>Point Bublex at a folder of markdown notes (any editor works, Obsidian is not required). Account pages, people pages and plays then show up here, read-only.</p>
      <ol>
        <li>Open <b>Settings, My sources</b> and enter the wiki folder, for example <code>~/Notes</code>.</li>
        <li>Mark pages with a <code>type:</code> line at the top: <code>type: account</code> for a customer, <code>type: person</code> for a contact.</li>
        <li>Link pages with <code>[[Page name]]</code>. Come back here: your pages appear in this view.</li>
      </ol>
      <pre aria-label="Example page">{EXAMPLE}</pre>
      <Link to={sourcesSettingsLink('wiki')} className="bx-wiki-btn pri"><SettingsIcon className="w-4 h-4" /> Open Settings, My sources</Link>
    </div>
  );
}

const SORT_KEY = 'bublex.wiki.sort';

/** The Bubble wiki: overview tiles, then a pages card (search, filters, rows) and the reader card. */
export default function WikiBubble(p: WikiBubbleProps) {
  const [kind, setKind] = useState<WikiKind | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const [sort, setSortState] = useState<WikiSort>(() => (getString(SORT_KEY) === 'recent' ? 'recent' : 'title'));
  const setSort = (s: WikiSort) => { setSortState(s); setString(SORT_KEY, s); };
  const shown: (WikiPageRef & Partial<WikiSearchHit>)[] = p.hits ?? p.all ?? [];
  const terms = useMemo(() => wikiTerms(p.query), [p.query]);
  const counts = useMemo(() => countByKind(shown), [shown]);
  const rows = useMemo(() => filterByKind(shown, kind, p.hits ? 'given' : sort), [shown, kind, p.hits, sort]);

  // "/" jumps to the search, like on the other pages (shortcut registry; a page in a background tab does not react)
  const tabActive = useIsActiveTab();
  useHotkey({
    combo: '/', description: 'Focus the search field', group: 'This page', scope: 'page', enabled: tabActive,
    handler: () => { search.current?.focus(); },
  });

  const wiki = p.status?.wiki;
  const synced = p.status?.documents?.updated_at;
  const tiles: { kind: WikiKind; n: number; label: string }[] = [
    { kind: 'account', n: wiki?.account_pages ?? counts.account, label: 'Account pages' },
    { kind: 'person', n: wiki?.people_pages ?? counts.person, label: 'People' },
    { kind: 'play', n: wiki?.plays ?? counts.play, label: 'Plays' },
    { kind: 'actions', n: wiki?.next_actions ?? counts.actions, label: 'Next actions' },
  ];

  return (
    <div className="bx-wiki">
      <div className="bx-wiki-top">
        <div>
          <h1>Wiki</h1>
          <p>
            Your markdown notes, read-only{p.found && synced ? ` · last sync ${new Date(synced).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : ''}
            {p.syncNote && <span className="bx-wiki-synced"><Check className="w-3.5 h-3.5" />{p.syncNote}</span>}
          </p>
        </div>
        <div className="bx-wiki-actions-bar">
          <Link to={sourcesSettingsLink('wiki')} className="bx-wiki-btn"><SettingsIcon className="w-4 h-4" /> My sources</Link>
          {p.found && (
            <button type="button" className="bx-wiki-btn pri" onClick={p.onSync} disabled={p.syncing}>
              <RefreshCw className={`w-4 h-4 ${p.syncing ? 'animate-spin' : ''}`} /> {p.syncing ? 'Syncing…' : 'Sync now'}
            </button>
          )}
        </div>
      </div>

      {!p.found ? <WikiEmpty /> : (
        <>
          <div className="bx-wiki-tiles">
            {tiles.map((t) => {
              const Icon = KIND_ICON[t.kind];
              return (
                <button key={t.kind} type="button" className={`bx-wiki-tile k-${t.kind} ${kind === t.kind ? 'on' : ''}`}
                  aria-pressed={kind === t.kind} onClick={() => setKind(kind === t.kind ? null : t.kind)}>
                  <Icon className="w-4 h-4" /><span>{t.label}</span><b>{t.n}</b>
                </button>
              );
            })}
          </div>

          <div className="bx-wiki-body">
            <aside className="bx-wiki-list" aria-label="Wiki pages">
              <label className="bx-wiki-search">
                <Search className="w-4 h-4" />
                <input ref={search} value={p.query} onChange={(e) => p.setQuery(e.target.value)} placeholder="Search wiki…" aria-label="Search wiki"
                  onKeyDown={(e) => { if (e.key === 'Escape') { p.setQuery(''); e.currentTarget.blur(); } }} />
                <kbd>/</kbd>
              </label>
              <div className="bx-wiki-chips" role="group" aria-label="Filter by kind">
                <button type="button" className={!kind ? 'on' : ''} onClick={() => setKind(null)}>All <span>{shown.length}</span></button>
                {KIND_ORDER.filter((k) => counts[k] > 0 || kind === k).map((k) => (
                  <button key={k} type="button" className={kind === k ? 'on' : ''} onClick={() => setKind(kind === k ? null : k)}>{KIND_LABEL[k]} <span>{counts[k]}</span></button>
                ))}
              </div>
              <div className="bx-wiki-sort" role="group" aria-label="Sort pages">
                {p.hits ? <span>{p.searching ? 'Searching…' : 'Best match first'}</span> : (
                  <>
                    <button type="button" className={sort === 'title' ? 'on' : ''} aria-pressed={sort === 'title'} onClick={() => setSort('title')}>A to Z</button>
                    <button type="button" className={sort === 'recent' ? 'on' : ''} aria-pressed={sort === 'recent'} onClick={() => setSort('recent')}>Recently changed</button>
                  </>
                )}
              </div>
              <nav className="bx-wiki-rows">
                {p.all === null && !p.error && <AiBubbles variant="field" label="Loading the pages" />}
                {p.searching && rows.length === 0 && <AiBubbles variant="field" label="Searching the wiki" />}
                {p.all && !p.searching && rows.length === 0 && <p className="bx-wiki-none">{p.hits ? 'No page matches.' : 'No pages in this filter.'}</p>}
                {rows.map((r) => {
                  const k = classifyPage(r);
                  const Icon = KIND_ICON[k];
                  const match = r.match ? wikiMatchLabel({ match: r.match, score: r.score }) : null;
                  return (
                    <Link key={r.slug} to={wikiHref(r.slug)} aria-current={r.slug === p.current ? 'page' : undefined} className={`bx-wiki-row ${r.slug === p.current ? 'on' : ''}`} title={r.title}>
                      <span className={`bx-wiki-ico k-${k}`}><Icon className="w-4 h-4" /></span>
                      <span className="bx-wiki-row-t">
                        <b>{r.title}</b>
                        <em>
                          {match && <span className={`bx-wiki-match is-${match.tone}`} title={match.title}>{match.text}</span>}
                          {!match && sort === 'recent' && r.modified ? `${KIND_LABEL[k]} · ${formatDateDe(r.modified)}` : r.slug === r.title ? KIND_LABEL[k] : `${KIND_LABEL[k]} · ${r.slug}`}
                        </em>
                        {r.snippet && <span className="bx-wiki-snip" dangerouslySetInnerHTML={{ __html: searchTextHtml(r.snippet, terms) }} />}
                      </span>
                    </Link>
                  );
                })}
              </nav>
            </aside>

            <main ref={p.mainRef} className="bx-wiki-main">
              {p.error && <div className="bx-wiki-error" role="alert">{p.error}</div>}
              {p.page && <WikiReader key={p.page.slug} page={p.page} onContentClick={p.onContentClick}
                includePrivate={p.includePrivate} onIncludePrivate={p.onIncludePrivate} />}
              {!p.page && !p.error && p.all && p.all.length === 0 && (
                <div className="bx-wiki-none big">The folder is set but holds no markdown pages yet ({plural(0, 'page')}).</div>
              )}
            </main>
          </div>
        </>
      )}
    </div>
  );
}
