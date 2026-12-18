import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { Activity, BookMarked, CalendarClock, Network, Newspaper, RefreshCw, Sparkles, Tags, Target } from 'lucide-react';
import type { Account } from '../../../types';
import type { AccountNews, AccountOverview, OverviewPlay, PlaybookResult } from '../../../services/api';
import { itemKey, plural, wikiHref } from '../../personal-sources/shared';
import AccountBrief from '../AccountBrief';
import AskAccountPanel from './AskAccountPanel';
import DocumentsBlock from './DocumentsBlock';
import { NewsCards } from './NewsList';
import NewsFootnote from './NewsFootnote';
import OrganisationBlock from './OrganisationBlock';
import PlaybooksPanel, { type PlaybookRequest } from './PlaybooksPanel';
import MissingSources from './MissingSources';
import PlaysList from './PlaysList';
import type { AccountQuestion } from './useAccountQuestion';
import { localToday, nextItems } from './nextItems';
import { sourcesSettingsLink } from '../../../utils/settings/sourcesTabs';

type TabId = 'overview' | 'plays' | 'topics' | 'people' | 'news' | 'playbooks';

const TEXT_LIMIT = 5;

/** A "Show all (n)" pill that replaces itself with the full list. */
function useReveal(total: number, first = TEXT_LIMIT) {
  const [all, setAll] = useState(false);
  return {
    limit: all ? total : first,
    button: !all && total > first
      ? <button type="button" onClick={() => setAll(true)} className="bx-showall-btn">Show all ({total})</button>
      : null,
  };
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="bx-empty-line">{children}</p>;
}

/**
 * The Bubble "Intelligence" hub of the account page: what is going on as an ink speech bubble with the Ask field
 * under it (answers appear in place), and the rest of the intelligence clustered in tabs. Every tab shows a short
 * version first. Panels stay mounted (hidden) so a half-filled playbook or a running answer survives a tab switch.
 */
export default function IntelligenceHub({ account, data, loadFailed, ask, askRef, news, newsBusy, onReloadNews, skills, onPlaybooks,
  playbookRequest, onPrepare, onSuggest, onContinue, tab, onTab }: {
  account: Account;
  data: AccountOverview | null;
  loadFailed: boolean;
  ask: AccountQuestion;
  askRef: RefObject<HTMLDivElement>;
  news: AccountNews | null;
  newsBusy: boolean;
  onReloadNews: () => void;
  skills: string[];
  onPlaybooks: (names: string[]) => void;
  playbookRequest: PlaybookRequest | null;
  onPrepare: (skill: string, play: OverviewPlay) => void;
  onSuggest: () => void;
  onContinue: (result: PlaybookResult, followUp: string) => void;
  tab: TabId;
  onTab: (t: TabId) => void;
}) {
  const submit = (q: string) => { void ask.submit(q); };
  const tabListRef = useRef<HTMLDivElement>(null);
  const recent = data?.recent ?? [];
  const next = useMemo(() => (data ? nextItems(data.planned, data.next_activities, localToday()) : []), [data]);
  const customerNews = news?.customer ?? [];
  const partnerNews = news?.ibm_and_partners ?? [];
  const newsCount = customerNews.length + partnerNews.length;
  const roleGaps = useMemo(
    () => (data?.plays ?? []).flatMap((p) => (p.roles ?? []).filter((r) => r.people.length === 0).map((r) => ({ play: p.play, role: r.role }))),
    [data]
  );

  const moreRecent = useReveal(Math.max(recent.length - 3, 0), 0);
  const plays = useReveal(data?.plays.length ?? 0, 4);
  const topics = useReveal(data?.topics.length ?? 0, 12);
  const maxMentions = data?.topics[0]?.mentions ?? 1;
  const mondayGroups = data?.monday?.groups ?? [];
  const initiatives = data?.initiatives ?? [];
  const newsOn = !!news?.enabled;
  const showNews = !!news;
  const showPlaybooks = skills.length > 0;

  const tabs: { id: TabId; label: string; icon: ReactNode; count?: number }[] = [
    { id: 'overview', label: 'Overview', icon: <Activity className="w-3.5 h-3.5" /> },
    { id: 'plays', label: 'Plays', icon: <Target className="w-3.5 h-3.5" />, count: data?.plays.length },
    { id: 'topics', label: 'Topics', icon: <Tags className="w-3.5 h-3.5" />, count: data?.topics.length },
    { id: 'people', label: 'People & org', icon: <Network className="w-3.5 h-3.5" />, count: roleGaps.length || undefined },
    ...(showNews ? [{ id: 'news' as const, label: 'News', icon: <Newspaper className="w-3.5 h-3.5" />, count: newsOn ? newsCount : undefined }] : []),
    ...(showPlaybooks ? [{ id: 'playbooks' as const, label: 'Playbooks', icon: <BookMarked className="w-3.5 h-3.5" /> }] : []),
  ];
  const active: TabId = tabs.some((t) => t.id === tab) ? tab : 'overview';

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const i = tabs.findIndex((t) => t.id === active);
    const to = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    onTab(to.id);
    requestAnimationFrame(() => tabListRef.current?.querySelector<HTMLElement>(`[data-tab="${to.id}"]`)?.focus());
  };

  return (
    <section id="overview" className="bx-hub scroll-mt-24" aria-label="Account intelligence">
      <header className="bx-hub-h">
        <Sparkles className="w-4 h-4" aria-hidden="true" />
        <h2>Intelligence</h2>
        <AccountBrief account={account} />
        {data && <span className="bx-hub-sub">{plural(data.entries_90_days, 'entry', 'entries')} in 90 days · {data.open_activities} open</span>}
      </header>

      {!data && !loadFailed && <p className="text-sm text-apple-gray-500 px-1" role="status" aria-live="polite">Loading…</p>}
      {loadFailed && <p className="text-sm text-error px-1" role="alert">Could not load the overview.</p>}

      <div className="bx-hub-top">
        {data && (
          <div className="bx-going bx-going-hub">
            <h3><Activity className="w-3.5 h-3.5" /> What's going on</h3>
            {recent.length === 0 ? (
              <p className="text-sm">Nothing logged in the last 90 days.</p>
            ) : (
              <ul className="bx-going-list">
                {recent.slice(0, 3).map((r) => (
                  <li key={itemKey(r)} className="flex gap-2">
                    <span className="shrink-0 tabular-nums bx-going-date">{r.date?.slice(5)}</span>
                    <span className="line-clamp-2">{r.title} <span className="bx-going-meta">· {r.type}, {r.outcome}</span></span>
                  </li>
                ))}
              </ul>
            )}
            <div className="bx-going-actions">
              <button data-ai-control type="button" onClick={onSuggest} disabled={ask.busy}
                title="Asks the chat below for 3-5 next actions from what's going on, open and overdue activities and the news"
                className="bg-primary rounded-lg inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> Suggest next actions
              </button>
              {!!data.overdue_activities && <span className="bx-going-overdue">{data.overdue_activities} overdue</span>}
            </div>
          </div>
        )}
        <div ref={askRef} className="bx-ask scroll-mt-4">
          <AskAccountPanel accountName={account.name} topic={data?.topics[0]?.topic} q={ask} />
        </div>
      </div>

      {data && (
        <>
          <div ref={tabListRef} role="tablist" aria-label="Account intelligence" className="bx-tabs" onKeyDown={onTabKey}>
            {tabs.map((t) => (
              <button key={t.id} type="button" role="tab" id={`hub-tab-${t.id}`} data-tab={t.id} aria-selected={active === t.id}
                aria-controls={`hub-panel-${t.id}`} tabIndex={active === t.id ? 0 : -1} onClick={() => onTab(t.id)}
                className={`bx-tab ${active === t.id ? 'is-on' : ''}`}>
                {t.icon} {t.label}{t.count !== undefined && t.count > 0 && <span className="bx-tab-n">{t.count}</span>}
              </button>
            ))}
          </div>

          <div role="tabpanel" id="hub-panel-overview" aria-labelledby="hub-tab-overview" hidden={active !== 'overview'} className="bx-panel">
            <MissingSources missing={data.missing} />
            {(next.length > 0 || !!data.overdue_activities) ? (
              <div>
                <h4 className="bx-h4"><CalendarClock className="w-3.5 h-3.5" /> Next
                  {!!data.overdue_activities && <span className="bx-warn">· {data.overdue_activities} overdue</span>}</h4>
                <ul className="bx-lines">
                  {next.map((n) => (
                    <li key={n.key}><span className="tabular-nums bx-date">{n.date.slice(5)}</span><span className="line-clamp-1">{n.title}</span></li>
                  ))}
                </ul>
              </div>
            ) : <Empty>Nothing planned next · create an activity to track a follow-up</Empty>}
            {recent.length > 3 ? (
              <div>
                <h4 className="bx-h4">Earlier entries</h4>
                <ul className="bx-lines">
                  {recent.slice(3, 3 + moreRecent.limit).map((r) => (
                    <li key={itemKey(r)}><span className="tabular-nums bx-date">{r.date?.slice(5)}</span><span className="line-clamp-1">{r.title} <span className="bx-muted">· {r.type}, {r.outcome}</span></span></li>
                  ))}
                </ul>
                {moreRecent.button}
              </div>
            ) : null}
            <DocumentsBlock documents={data.documents} />
            {data.themes.length > 0 && (
              <div className="bx-chips">
                {data.themes.map((t) => <Link key={t.slug} to={wikiHref(t.slug)} className="bx-chip">{t.title}</Link>)}
              </div>
            )}
          </div>

          <div role="tabpanel" id="hub-panel-plays" aria-labelledby="hub-tab-plays" hidden={active !== 'plays'} className="bx-panel">
            <PlaysList accountId={account.id} plays={data.plays.slice(0, plays.limit)} skills={skills} onPrepare={onPrepare} />
            {plays.button}
            {(mondayGroups.length > 0 || initiatives.length > 0) && (
              <details className="bx-more">
                <summary>More: {[mondayGroups.length > 0 && `${mondayGroups.length} monday.com groups`, initiatives.length > 0 && `${Math.min(initiatives.length, 6)} decks`].filter(Boolean).join(' · ')}</summary>
                {mondayGroups.length > 0 && (
                  <ul className="bx-lines mt-2">
                    {mondayGroups.map((g) => (
                      <li key={`${g.board}-${g.group}`}>
                        <span className="line-clamp-1 flex-1" title={`${g.board} · ${g.group}`}>{g.group}{g.owners.length > 0 && <span className="bx-muted"> · {g.owners.join(', ')}</span>}</span>
                        <span className="bx-muted tabular-nums whitespace-nowrap">{g.open} open / {g.items}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {initiatives.length > 0 && (
                  <ul className="bx-lines mt-2">
                    {initiatives.slice(0, 6).map((i) => (
                      <li key={i.slug}><Link to={wikiHref(i.slug)} className="line-clamp-1 flex-1 hover:text-primary" title={i.title}>{i.title}</Link><span className="bx-muted tabular-nums">{i.pages}</span></li>
                    ))}
                  </ul>
                )}
              </details>
            )}
          </div>

          <div role="tabpanel" id="hub-panel-topics" aria-labelledby="hub-tab-topics" hidden={active !== 'topics'} className="bx-panel">
            {data.topics.length === 0 ? (
              <Empty>No topics yet · add products in Settings → Product Highlights or My sources</Empty>
            ) : (
              <>
                <div className="bx-topics bx-topics-cloud">
                  {data.topics.slice(0, topics.limit).map((t) => (
                    <button key={t.topic} type="button" onClick={() => submit(`Who is working with ${t.topic}?`)} disabled={ask.busy}
                      style={{ ['--n' as string]: t.mentions / maxMentions }} className="bx-topic" title={`Ask: who is working with ${t.topic}?`}>
                      <span>{t.topic}</span><span>{t.mentions}</span>
                    </button>
                  ))}
                </div>
                {topics.button}
              </>
            )}
          </div>

          <div role="tabpanel" id="hub-panel-people" aria-labelledby="hub-tab-people" hidden={active !== 'people'} className="bx-panel">
            {data.organisation
              ? <OrganisationBlock organisation={data.organisation} onAsk={submit} compact />
              : <Empty>No org chart for this account yet · add one in Settings → My sources</Empty>}
            {roleGaps.length > 0 && (
              <div>
                <h4 className="bx-h4"><Target className="w-3.5 h-3.5" /> Buying-group roles nobody fills yet</h4>
                <div className="bx-chips">
                  {roleGaps.slice(0, 12).map((g) => <span key={`${g.play}|${g.role}`} className="bx-chip bx-chip-gap" title={`In the ${g.play} play`}>{g.role} <span className="bx-muted">· {g.play}</span></span>)}
                </div>
              </div>
            )}
          </div>

          {showNews && (
            <div role="tabpanel" id="hub-panel-news" aria-labelledby="hub-tab-news" hidden={active !== 'news'} className="bx-panel">
              <div className="flex items-center">
                <h4 className="bx-h4 flex-1"><Newspaper className="w-3.5 h-3.5" /> In the news</h4>
                <button type="button" onClick={onReloadNews} disabled={newsBusy || !newsOn} className="bx-icon-btn" title="Download the feeds again" aria-label="Download the news feeds again">
                  <RefreshCw className={`w-3.5 h-3.5 ${newsBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
                </button>
              </div>
              {!newsOn ? (
                <Empty>News feeds are off. Add public feeds in <Link to={sourcesSettingsLink('news')} className="underline hover:text-primary">Settings → My sources</Link>.</Empty>
              ) : newsCount === 0 ? (
                <Empty>No matching headlines yet · <Link to={sourcesSettingsLink('news')} className="underline hover:text-primary">Manage feeds in My sources</Link></Empty>
              ) : (
                <NewsCards groups={[{ id: 'customer', label: account.name, items: customerNews }, { id: 'partners', label: 'Vendor and partners', items: partnerNews }]} />
              )}
              {newsOn && news?.fetched_at && <NewsFootnote sources={news.sources} fetchedAt={news.fetched_at} errors={news.errors} />}
            </div>
          )}

          <div role="tabpanel" id="hub-panel-playbooks" aria-labelledby="hub-tab-playbooks" hidden={active !== 'playbooks'} className="bx-panel">
            {/* AiModelPill for `playbooks` sits in the panel's own heading */}
            <PlaybooksPanel account={account} topics={data.topics} onContinue={onContinue} continueBusy={ask.busy}
              request={playbookRequest} onPlaybooks={onPlaybooks} />
          </div>
        </>
      )}
    </section>
  );
}

export type { TabId };
