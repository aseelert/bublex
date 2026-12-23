import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { featuresLink } from '../../utils/settings/featuresLink';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { getPersonalSources, getWikiPage, getWikiPages, searchWiki, syncPersonalSources, type PersonalSourcesStatus, type WikiPage as WikiPageData, type WikiPageRef, type WikiSearchHit } from '../../services/api';
import WikiBubble from './WikiBubble';
import { usePersonalSourcesEnabled } from './usePersonalSourcesEnabled';
import PersonalSourcesLayout from './PersonalSourcesLayout';
import { card, errorText, isPlainLeftClick, plural } from './shared';
import { useIncludePrivate } from '../../hooks/useIncludePrivate';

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
  const [hits, setHits] = useState<WikiSearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [page, setPage] = useState<WikiPageData | null>(null);
  const [error, setError] = useState('');
  const main = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<PersonalSourcesStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState('');
  const [reload, setReload] = useState(0);
  // "Notes that name it" lists the notes of personal accounts only when this is on
  const [includePrivate, setIncludePrivate] = useIncludePrivate('wiki');

  // Each effect ignores responses that arrive after it was superseded (new query, new page) or the page closed.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    getWikiPages()
      .then((r) => { if (!cancelled) { setAll(r.pages); setFound(r.found); } })
      .catch(() => { if (!cancelled) setError('Could not read the wiki.'); });
    return () => { cancelled = true; };
  }, [enabled, reload]);

  // Counts and the last sync time for the overview tiles.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    getPersonalSources().then((r) => { if (!cancelled) setStatus(r.status); }).catch(() => {});
    return () => { cancelled = true; };
  }, [enabled, reload]);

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
    if (!enabled || !query.trim()) { setHits(null); setSearching(false); return; }
    let cancelled = false;
    setSearching(true);
    const t = window.setTimeout(() => {
      // by words and by meaning; the list shows the pages of personal accounts too, so the search finds them
      searchWiki({ q: query.trim(), include_private: true, limit: 50 })
        .then((r) => { if (!cancelled) setHits(r.pages); })
        .catch(() => { if (!cancelled) setHits([]); })
        .finally(() => { if (!cancelled) setSearching(false); });
    }, 300);
    return () => { cancelled = true; window.clearTimeout(t); };
  }, [enabled, query]);

  const current = slug ?? (all ? homeSlug(all) : null);
  useEffect(() => {
    if (!enabled || !current) return;
    let cancelled = false;
    setError('');
    getWikiPage(current, { include_private: includePrivate })
      .then((p) => {
        if (cancelled) return;
        // the same page again (Include private switched): keep the reading position
        setPage((old) => { if (old?.slug !== p.slug) main.current?.scrollTo({ top: 0 }); return p; });
      })
      .catch(() => { if (!cancelled) { setPage(null); setError(`No wiki page "${current}".`); } });
    return () => { cancelled = true; };
  }, [enabled, current, includePrivate]);

  // The person adds the vault in Obsidian and comes back: ask again, so the button opens the page without a reload.
  const vaultMissing = page?.obsidian_vault_known === false;
  useEffect(() => {
    if (!enabled || !current || !vaultMissing) return;
    let cancelled = false;
    const again = () => {
      getWikiPage(current, { include_private: includePrivate }).then((p) => { if (!cancelled) setPage(p); }).catch(() => {});
    };
    window.addEventListener('focus', again);
    return () => { cancelled = true; window.removeEventListener('focus', again); };
  }, [enabled, current, includePrivate, vaultMissing]);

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
          <Link className="text-primary underline" to={featuresLink('personal_sources')}>Settings → Admin → Features</Link>.
        </div>
      )}
      {enabled && (
        <WikiBubble found={found} all={all} hits={hits} searching={searching} query={query} setQuery={setQuery} current={current} page={page} error={error}
          status={status} syncing={syncing} syncNote={syncNote} onSync={syncNow} onContentClick={onContentClick} mainRef={main}
          includePrivate={includePrivate} onIncludePrivate={setIncludePrivate} />
      )}
    </PersonalSourcesLayout>
  );
}
