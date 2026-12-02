import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, CalendarClock, Newspaper, RefreshCw, Sparkles, Tags, Target } from 'lucide-react';
import type { Account } from '../../types';
import { getAccountOverview, type AccountOverview, type OverviewPlay, type PlaybookResult } from '../../services/api';
import { usePersonalSourcesEnabled } from '../personal-sources/usePersonalSourcesEnabled';
import { itemKey, wikiHref } from '../personal-sources/shared';
import { Card, isBubbleLayout } from './ui';
import IntelligenceHub, { type TabId } from './overview/IntelligenceHub';
import { Block } from './overview/Block';
import AskAccountPanel from './overview/AskAccountPanel';
import DocumentsBlock from './overview/DocumentsBlock';
import { NewsLines } from './overview/NewsList';
import NewsFootnote from './overview/NewsFootnote';
import OrganisationBlock from './overview/OrganisationBlock';
import PlaybooksPanel, { type PlaybookRequest } from './overview/PlaybooksPanel';
import MissingSources from './overview/MissingSources';
import PlaysList from './overview/PlaysList';
import { useAccountNews } from './overview/useAccountNews';
import { useAccountQuestion } from './overview/useAccountQuestion';
import { playbookTurn } from './overview/askConversation';
import { localToday, nextItems } from './overview/nextItems';

/**
 * What is going on at the account (ledger, activities, topics, plays) and a question box answered by the local
 * model from the org chart, plays, contacts, notes and wiki. Hidden while personal sources are off.
 * Rendered with key={account.id}, so all state starts fresh for each account.
 */
export default function AccountOverviewCard({ account }: { account: Account }) {
  const enabled = usePersonalSourcesEnabled();
  const [data, setData] = useState<AccountOverview | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const ask = useAccountQuestion(account.id, account.name);
  const askRef = useRef<HTMLDivElement>(null);
  const { news, busy: newsBusy, reload: reloadNews } = useAccountNews(account.id, enabled);
  const [skills, setSkills] = useState<string[]>([]);
  const [playbookRequest, setPlaybookRequest] = useState<PlaybookRequest | null>(null);
  const [hubTab, setHubTab] = useState<TabId>('overview');
  const onPlaybooks = useCallback((names: string[]) => setSkills(names), []);
  const prepare = (skill: string, play: OverviewPlay) => {
    setPlaybookRequest({ skill, topic: play.play, goal: play.next_step ?? '', nonce: Date.now() });
    setHubTab('playbooks');
  };

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setData(null);
    setLoadFailed(false);
    getAccountOverview(account.id)
      .then((d) => { if (!cancelled) setData(d); })
      .catch(() => { if (!cancelled) setLoadFailed(true); });
    return () => { cancelled = true; };
  }, [enabled, account.id]);

  if (!enabled) return null;

  const submit = (q: string) => { void ask.submit(q); };
  /** A playbook result becomes a turn of the Ask conversation (once) and the follow-up is asked there. */
  const continueInChat = (result: PlaybookResult, followUp: string) => {
    if (ask.busy || followUp.trim().length < 3 || !ask.seedTurn(playbookTurn(result))) return;
    void ask.submit(followUp);
    askRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };
  /** Next best actions from what's going on and the matched news, asked in the account's chat (refine or save there). */
  const suggestNext = () => {
    if (ask.busy) return;
    void ask.submit(`What are my next best actions for ${account.name}, based on what's going on, open and overdue activities and the news?`);
    askRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };
  const maxMentions = data?.topics[0]?.mentions ?? 1;
  const mondayGroups = data?.monday?.groups ?? [];
  const initiatives = data?.initiatives ?? [];
  const customerNews = news?.customer ?? [];
  const partnerNews = news?.ibm_and_partners ?? [];
  const feedErrors = news?.errors ?? [];
  const next = data ? nextItems(data.planned, data.next_activities, localToday()) : [];

  // Bubble: one calm hub (speech bubble, Ask field, tabs) instead of the stacked blocks
  if (isBubbleLayout()) {
    return (
      <IntelligenceHub account={account} data={data} loadFailed={loadFailed} ask={ask} askRef={askRef} news={news} newsBusy={newsBusy}
        onReloadNews={() => void reloadNews()} skills={skills} onPlaybooks={onPlaybooks} playbookRequest={playbookRequest}
        onPrepare={prepare} onSuggest={suggestNext} onContinue={continueInChat} tab={hubTab} onTab={setHubTab} />
    );
  }

  return (
    <Card id="overview" title="Overview" icon={<Sparkles className="w-5 h-5" />}>
      {!data && !loadFailed && <p className="text-sm text-apple-gray-500" role="status" aria-live="polite">Loading…</p>}
      {loadFailed && <p className="text-sm text-error" role="alert">Could not load the overview.</p>}
      {data && (
        <div className="space-y-6">
          <MissingSources missing={data.missing} />
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Block className="bx-going" icon={<Activity className="w-3.5 h-3.5" />} title="What's going on">
              <p className="text-sm text-apple-gray-600 mb-2">{data.entries_90_days} entries in the last 90 days · {data.open_activities} open activities</p>
              <button type="button" onClick={suggestNext} disabled={ask.busy}
                title="Asks the chat below for 3-5 next actions from what's going on, open and overdue activities and the news"
                className="mb-2 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-primary text-white text-xs font-semibold shadow-sm hover:bg-primary-hover disabled:opacity-50">
                <Sparkles className="w-3.5 h-3.5" /> Suggest next actions
              </button>
              <ul className="space-y-1.5 text-sm">
                {data.recent.slice(0, 4).map((r) => (
                  <li key={itemKey(r)} className="flex gap-2">
                    <span className="shrink-0 tabular-nums text-apple-gray-500">{r.date?.slice(5)}</span>
                    <span className="text-apple-gray-800 line-clamp-2">{r.title} <span className="text-apple-gray-400">· {r.type}, {r.outcome}</span></span>
                  </li>
                ))}
              </ul>
              {(next.length > 0 || !!data.overdue_activities) && (
                <div className="mt-3">
                  <div className="text-xs text-apple-gray-500 mb-1 flex items-center gap-1">
                    <CalendarClock className="w-3.5 h-3.5" /> Next
                    {!!data.overdue_activities && <span className="text-red-600">· {data.overdue_activities} overdue</span>}
                  </div>
                  <ul className="space-y-1 text-sm">
                    {next.map((n) => (
                      <li key={n.key} className="flex gap-2"><span className="shrink-0 tabular-nums text-apple-gray-500">{n.date.slice(5)}</span><span className="text-apple-gray-800 line-clamp-1">{n.title}</span></li>
                    ))}
                  </ul>
                </div>
              )}
              <DocumentsBlock documents={data.documents} />
            </Block>

            <Block className="bx-topics-block" icon={<Tags className="w-3.5 h-3.5" />} title="Top topics and products">
              {data.topics.length === 0 && <p className="text-sm text-apple-gray-500">No topics found. Add products in Settings → Product Highlights or My sources.</p>}
              <div className="bx-topics space-y-1.5">
                {data.topics.slice(0, 8).map((t) => (
                  <button key={t.topic} type="button" onClick={() => submit(`Who is working with ${t.topic}?`)}
                    style={{ ['--n' as string]: t.mentions / maxMentions }} className="bx-topic w-full flex items-center gap-2 text-sm text-left group" title={`Ask: who is working with ${t.topic}?`}>
                    <span className="w-28 truncate text-apple-gray-800 group-hover:text-primary">{t.topic}</span>
                    <span className="flex-1 h-1.5 rounded-full bg-apple-gray-100 overflow-hidden" aria-hidden="true"><span className="block h-full bg-primary rounded-full" style={{ width: `${Math.round((t.mentions / maxMentions) * 100)}%` }} /></span>
                    <span className="w-6 text-right tabular-nums text-apple-gray-500">{t.mentions}</span>
                  </button>
                ))}
              </div>
              {data.themes.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {data.themes.map((t) => (
                    <Link key={t.slug} to={wikiHref(t.slug)} className="px-2 py-0.5 rounded-full bg-apple-gray-100 text-xs text-apple-gray-700 hover:bg-apple-gray-200">{t.title}</Link>
                  ))}
                </div>
              )}
            </Block>

            <Block icon={<Target className="w-3.5 h-3.5" />} title="Plays and initiatives">
              <PlaysList accountId={account.id} plays={data.plays} skills={skills} onPrepare={prepare} />
              {(mondayGroups.length > 0 || initiatives.length > 0) && (
                <details className="mt-4 text-sm">
                  <summary className="cursor-pointer text-xs text-apple-gray-500 hover:text-primary">
                    More: {[mondayGroups.length > 0 && `${mondayGroups.length} monday.com groups`, initiatives.length > 0 && `${Math.min(initiatives.length, 6)} decks`].filter(Boolean).join(' · ')}
                  </summary>
              {mondayGroups.length > 0 && (
                <div className="mt-2">
                  <div className="text-xs text-apple-gray-500 mb-1">From monday.com</div>
                  <ul className="space-y-1.5 text-sm">
                    {mondayGroups.map((g) => (
                      <li key={`${g.board}-${g.group}`}>
                        <div className="flex gap-2">
                          <span className="flex-1 text-apple-gray-800 line-clamp-1" title={`${g.board} · ${g.group}`}>{g.group}</span>
                          <span className="text-xs text-apple-gray-500 tabular-nums whitespace-nowrap">{g.open} open / {g.items}</span>
                        </div>
                        {(g.owners.length > 0 || g.next.length > 0) && (
                          <div className="text-xs text-apple-gray-500 line-clamp-1">
                            {g.owners.join(', ')}{g.next[0] && ` · next ${g.next[0].due.slice(5)}: ${g.next[0].name}`}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {initiatives.length > 0 && (
                <div className="mt-2">
                  <div className="text-xs text-apple-gray-500 mb-1">From your decks</div>
                  <ul className="space-y-1 text-sm">
                    {initiatives.slice(0, 6).map((i) => (
                      <li key={i.slug} className="flex gap-2">
                        <Link to={wikiHref(i.slug)} className="flex-1 text-apple-gray-800 hover:text-primary line-clamp-1" title={i.title}>{i.title}</Link>
                        <span className="text-xs text-apple-gray-500 tabular-nums">{i.pages}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
                </details>
              )}
              {news?.enabled && (customerNews.length > 0 || partnerNews.length > 0) && (
                <div className="mt-4">
                  <div className="text-xs text-apple-gray-500 mb-1 flex items-center gap-1"><Newspaper className="w-3.5 h-3.5" /> In the news
                    <button type="button" onClick={() => void reloadNews()} disabled={newsBusy} className="ml-auto text-apple-gray-400 hover:text-primary"
                      title="Download the feeds again" aria-label="Download the news feeds again">
                      <RefreshCw className={`w-3.5 h-3.5 ${newsBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
                    </button>
                  </div>
                  <ul className="space-y-1.5">
                    <NewsLines items={customerNews} limit={2} />
                    <NewsLines items={partnerNews} limit={2} />
                  </ul>
                </div>
              )}
              {news?.enabled && news.fetched_at && <NewsFootnote sources={news.sources} fetchedAt={news.fetched_at} errors={feedErrors} />}
            </Block>
          </div>

          {data.organisation && <OrganisationBlock organisation={data.organisation} onAsk={submit} />}

          <PlaybooksPanel account={account} topics={data.topics} onContinue={continueInChat} continueBusy={ask.busy}
            request={playbookRequest} onPlaybooks={onPlaybooks} />

          <div ref={askRef} className="scroll-mt-4">
            <AskAccountPanel accountName={account.name} topic={data.topics[0]?.topic} q={ask} />
          </div>
        </div>
      )}
    </Card>
  );
}
