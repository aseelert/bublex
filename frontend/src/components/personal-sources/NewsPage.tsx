import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, Linkedin, Newspaper, RefreshCw, Search, Settings as SettingsIcon } from 'lucide-react';
import { getLatestNews, type LatestNews, type LatestNewsItem } from '../../services/api';
import { useIsActiveTab } from '../../contexts/PageTabsContext';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import { useHotkey } from '../../hooks/useHotkeys';
import { useIncludePrivate } from '../../hooks/useIncludePrivate';
import { ACCOUNT_NAME_CLASS, maskAccountText, useAccountMask } from '../../utils/account/accountMask';
import { featuresLink } from '../../utils/settings/featuresLink';
import { sourcesSettingsLink } from '../../utils/settings/sourcesTabs';
import { relativeDate } from '../account-page/overview/NewsList';
import AiBubbles from '../common/AiBubbles';
import BxSelect from '../common/BxSelect';
import IncludePrivateChip from '../common/IncludePrivateChip';
import PersonalSourcesLayout from './PersonalSourcesLayout';
import { filterNews, groupNews, newsAccounts, newsOpener } from './newsGroups';
import { card, errorText, isHttpLink, itemKey, plural } from './shared';
import { useNewsEnabled } from './usePersonalSourcesEnabled';

const LIMIT = 500;
/** Headlines shown before "Show more". */
const PAGE = 60;

/** One headline: the title opens the article, each account opens its page or a LinkedIn message about the news. */
function NewsRow({ item, linkedIn }: { item: LatestNewsItem; linkedIn: boolean }) {
  return (
    <li className="bx-news-card bx-newsp-row" data-testid="news-row">
      <span className="bx-news-ico" aria-hidden="true">{(item.source.trim()[0] ?? '?').toUpperCase()}</span>
      <div className="bx-news-main">
        {isHttpLink(item.link) ? (
          <a href={item.link} target="_blank" rel="noopener noreferrer" className="bx-newsp-title">
            {item.title}<ExternalLink className="bx-newsp-out" aria-hidden="true" />
          </a>
        ) : <span className="bx-newsp-title">{item.title}</span>}
        {item.summary && <p className="bx-newsp-sum">{item.summary}</p>}
        <div className="bx-newsp-meta">
          <span>{item.source}{item.date ? ` · ${relativeDate(item.date)}` : ''}</span>
          {item.accounts.map((a) => (
            <span key={a.id} className="bx-newsp-acct">
              <Link to={`/accounts/${a.id}`} className={ACCOUNT_NAME_CLASS}>{a.name}</Link>
              {linkedIn && (
                <Link to={`/accounts/${a.id}/linkedin`} state={{ opener: newsOpener(item) }} className="bx-newsp-li"
                  title="Write a LinkedIn message that opens with this news" aria-label="Write a LinkedIn message about this news">
                  <Linkedin className="w-3.5 h-3.5" />
                </Link>
              )}
            </span>
          ))}
        </div>
      </div>
    </li>
  );
}

/** /news: the newest headlines of all feeds, with the accounts they are about. */
export default function NewsPage() {
  const enabled = useNewsEnabled();
  const linkedIn = useFeatureFlags()('linkedin_outreach');
  const masked = useAccountMask();
  const [includePrivate, setIncludePrivate] = useIncludePrivate('news');
  const [news, setNews] = useState<LatestNews | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [onlyAccounts, setOnlyAccounts] = useState(false);
  const [accountId, setAccountId] = useState<number | null>(null);
  const [shown, setShown] = useState(PAGE);
  const search = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  // What is downloaded already shows at once; when it is old, the feeds are downloaded behind it.
  const load = useCallback(async (refresh: boolean) => {
    const mine = ++seq.current;
    const get = (again: boolean) => getLatestNews({ include_private: includePrivate, limit: LIMIT, refresh: again || undefined });
    setError('');
    try {
      let answer: LatestNews | null = null;
      if (!refresh) {
        answer = await get(false);
        if (mine !== seq.current) return;
        setNews(answer);
      }
      if (refresh || answer?.outdated) {
        setRefreshing(true);
        const latest = await get(true);
        if (mine === seq.current) setNews(latest);
      }
    } catch (e) {
      if (mine === seq.current) setError(errorText(e, 'Could not load the news.'));
    } finally {
      if (mine === seq.current) setRefreshing(false);
    }
  }, [includePrivate]);

  useEffect(() => { if (enabled) void load(false); }, [enabled, load]);

  const tabActive = useIsActiveTab();
  useHotkey({
    combo: '/', description: 'Focus the search field', group: 'This page', scope: 'page', enabled: tabActive,
    handler: () => { search.current?.focus(); },
  });

  const items = useMemo(() => news?.items ?? [], [news]);
  const accounts = useMemo(() => newsAccounts(items), [items]);
  const activeAccount = accounts.some((a) => a.id === accountId) ? accountId : null;
  const found = useMemo(() => filterNews(items, { query, onlyAccounts, accountId: activeAccount }), [items, query, onlyAccounts, activeAccount]);
  const groups = useMemo(() => groupNews(found.slice(0, shown)), [found, shown]);
  useEffect(() => { setShown(PAGE); }, [query, onlyAccounts, activeAccount]);

  const withAccounts = useMemo(() => items.filter((i) => i.accounts.length > 0).length, [items]);
  const failed = news?.errors ?? [];
  const noFeeds = !!news?.reason;

  return (
    <PersonalSourcesLayout>
      {enabled === false && (
        <div className={`${card} max-w-3xl mx-auto mt-8 p-5 text-sm text-apple-gray-700`}>
          News is part of <span className="font-medium">Personal sources</span>. Switch on <span className="font-medium">News feeds for accounts</span> in{' '}
          <Link className="text-primary underline" to={featuresLink('personal_sources_news')}>Settings → Admin → Features</Link>.
        </div>
      )}
      {enabled && (
        <div className="bx-newsp">
          <div className="bx-newsp-wrap">
            <div className="bx-wiki-top">
              <div>
                <h1>News</h1>
                <p>
                  The latest headlines about your accounts
                  {news?.fetched_at ? ` · downloaded ${new Date(news.fetched_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : ''}
                </p>
              </div>
              <div className="bx-wiki-actions-bar">
                <Link to={sourcesSettingsLink('news')} className="bx-wiki-btn"><SettingsIcon className="w-4 h-4" /> Feeds</Link>
                {!noFeeds && (
                  <button type="button" className="bx-wiki-btn pri" onClick={() => void load(true)} disabled={refreshing || !news}>
                    {refreshing ? <AiBubbles variant="dots" label="Downloading the feeds" /> : <RefreshCw className="w-4 h-4" />} {refreshing ? 'Downloading' : 'Refresh'}
                  </button>
                )}
              </div>
            </div>

            {error && <div className="bx-wiki-error" role="alert">{error}</div>}
            {!news && !error && <AiBubbles variant="field" label="Loading the news" />}

            {noFeeds && (
              <div className="bx-wiki-empty">
                <div className="bx-wiki-empty-ico"><Newspaper className="w-7 h-7" /></div>
                <h2>No news feeds yet</h2>
                <p>Add the newsroom or blog of a customer, or a Google News search for each account with one click. The headlines then show up here and on the account pages.</p>
                <Link to={sourcesSettingsLink('news')} className="bx-wiki-btn pri"><SettingsIcon className="w-4 h-4" /> Add feeds in My sources</Link>
              </div>
            )}

            {news && !noFeeds && (
              <>
                <div className="bx-newsp-tools">
                  <label className="bx-wiki-search">
                    <Search className="w-4 h-4" />
                    <input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search headlines…" aria-label="Search headlines"
                      onKeyDown={(e) => { if (e.key === 'Escape') { setQuery(''); e.currentTarget.blur(); } }} />
                    <kbd>/</kbd>
                  </label>
                  <div className="bx-wiki-chips" role="group" aria-label="Filter headlines">
                    <button type="button" className={!onlyAccounts ? 'on' : ''} aria-pressed={!onlyAccounts} onClick={() => setOnlyAccounts(false)}>All <span>{items.length}</span></button>
                    <button type="button" className={onlyAccounts ? 'on' : ''} aria-pressed={onlyAccounts} onClick={() => setOnlyAccounts(true)}>About my accounts <span>{withAccounts}</span></button>
                  </div>
                  {accounts.length > 1 && (
                    <BxSelect value={activeAccount ?? ''} onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : null)} aria-label="Account" className="bx-newsp-select">
                      <option value="">Every account</option>
                      {accounts.map((a) => <option key={a.id} value={a.id}>{`${maskAccountText(a.name, masked)} (${a.count})`}</option>)}
                    </BxSelect>
                  )}
                  <IncludePrivateChip value={includePrivate} onChange={setIncludePrivate} />
                </div>

                {found.length === 0 && (refreshing
                  ? <AiBubbles variant="field" label="Downloading the feeds" />
                  : <p className="bx-wiki-none big">{items.length ? 'No headline matches.' : 'The feeds have no headlines at the moment.'}</p>)}

                {groups.map((g) => (
                  <section key={g.label} aria-label={g.label}>
                    <h2 className="bx-news-group">{g.label}</h2>
                    <ul className="bx-news">{g.items.map((i) => <NewsRow key={itemKey(i)} item={i} linkedIn={linkedIn} />)}</ul>
                  </section>
                ))}
                {found.length > shown && (
                  <button type="button" className="bx-wiki-btn bx-newsp-more" onClick={() => setShown((n) => n + PAGE)}>Show more ({found.length - shown})</button>
                )}
                {news.total > items.length && found.length <= shown && <p className="bx-newsp-foot">The newest {items.length} of {news.total} headlines.</p>}

                {failed.length > 0 && (
                  <details className="bx-newsp-foot">
                    <summary>{plural(failed.length, 'feed')} could not be read; {failed.length === 1 ? 'its' : 'their'} last headlines stay</summary>
                    <ul>{failed.map((f) => <li key={f.feed}><span className={ACCOUNT_NAME_CLASS}>{f.feed}</span>: {f.error}</li>)}</ul>
                  </details>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </PersonalSourcesLayout>
  );
}
