import { useCallback, useEffect, useRef, useState } from 'react';
import type { Account } from '../../types';
import { getAccountOverview, type AccountOverview, type OverviewPlay, type PlaybookResult } from '../../services/api';
import { usePersonalSourcesEnabled } from '../personal-sources/usePersonalSourcesEnabled';
import IntelligenceHub, { type TabId } from './overview/IntelligenceHub';
import { type PlaybookRequest } from './overview/PlaybooksPanel';
import { useAccountNews } from './overview/useAccountNews';
import { useAccountQuestion } from './overview/useAccountQuestion';
import { playbookTurn } from './overview/askConversation';

/**
 * The account's intelligence hub: what is going on (ledger, activities, topics, plays) and a question box answered by
 * the local model from the org chart, plays, contacts, notes and wiki. Hidden while personal sources are off.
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
  return (
    <IntelligenceHub account={account} data={data} loadFailed={loadFailed} ask={ask} askRef={askRef} news={news} newsBusy={newsBusy}
      onReloadNews={() => void reloadNews()} skills={skills} onPlaybooks={onPlaybooks} playbookRequest={playbookRequest}
      onPrepare={prepare} onSuggest={suggestNext} onContinue={continueInChat} tab={hubTab} onTab={setHubTab} />
  );
}
