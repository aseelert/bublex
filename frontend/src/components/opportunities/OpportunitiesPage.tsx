/**
 * Opportunities page (/opportunities)
 * ===================================
 *
 * The pipeline as a page of its own: header with the open total and how many opportunities were
 * not checked recently, colour tiles from GET /api/opportunities/summary, and the same board /
 * list / tiles views, filters and bulk actions as Settings > Opportunities & links (it renders that
 * section in `page` mode, so there is only one implementation). Opening a row goes to
 * /opportunities/:id. `/opportunities?stale=1` starts with the "not checked for N+ days" filter on.
 * Stale threshold: `stale_opportunity_days` of the Today feed (Settings > Activities), else 14.
 */
import { useIsActiveTab } from '../../contexts/PageTabsContext';
import AiBubbles from '../common/AiBubbles';
import { useCallback, useEffect, useState, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ClipboardCheck, RefreshCw, Target } from 'lucide-react';
import IncludePrivateChip from '../common/IncludePrivateChip';
import { useIncludePrivate } from '../../hooks/useIncludePrivate';
import PipelineReview from './PipelineReview';
import TopNav from '../common/TopNav';
import { showToast } from '../common/Toast';
import { OpportunitiesSection } from '../settings/sections/OpportunitiesSection';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import { useNotifications } from '../../hooks/useNotifications';
import { getOpportunitiesSummary, type OpportunitiesSummary } from '../../services/api';
import { DEFAULT_STALE_DAYS } from '../../utils/opportunity/pipeline';
import { opportunitiesSubtitle } from '../../utils/opportunity/staleBadge';
import { useAgentDataChanged } from '../../utils/agent/dataChanged';
import { compactMoney } from '../settings/sections/PipelineViews';

export default function OpportunitiesPage() {
  const [params] = useSearchParams();
  const staleParam = params.get('stale') === '1';
  const todayEnabled = useFeatureFlags()('today_digest');
  const { feed } = useNotifications(todayEnabled);
  const staleDays = feed?.thresholds.stale_opportunity_days ?? DEFAULT_STALE_DAYS;
  const [summary, setSummary] = useState<OpportunitiesSummary | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [includePrivate, setIncludePrivate] = useIncludePrivate('opportunities');
  // Reload the board after the review and whenever this (remembered) page is shown again,
  // so a card checked elsewhere never still says "Stale"
  const [reloadKey, setReloadKey] = useState(0);
  const closeReview = useCallback(() => { setReviewing(false); setReloadKey((k) => k + 1); }, []);
  const active = useIsActiveTab();
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) { setReloadKey((k) => k + 1); loadSummary(); }
    wasActive.current = active;
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadSummary = useCallback(() => {
    getOpportunitiesSummary({ stale_days: staleDays, ...(includePrivate ? { include_private: true } : {}) }).then(setSummary).catch(() => { /* tiles stay as they are */ });
  }, [staleDays, includePrivate]);
  useEffect(() => { loadSummary(); }, [loadSummary]);
  useAgentDataChanged(({ kinds }) => {
    if (kinds.includes('opportunity')) {
      loadSummary();
      setReloadKey((key) => key + 1);
    }
  });

  const open = summary?.open;
  const won = summary?.outcomes?.won;
  const tiles: Array<{ tone: string; label: string; value: string; sub: string; to?: string }> = [
    { tone: 'sky', label: 'Open pipeline', value: open ? compactMoney(open.amount) : '…', sub: open ? `${open.count} open` : ' ' },
    {
      tone: 'butter', label: `Not checked for ${staleDays}+ days`, value: summary ? String(summary.stale) : '…',
      sub: summary ? (summary.stale ? 'show them' : 'all up to date') : ' ', to: summary?.stale ? '/opportunities?stale=1' : undefined,
    },
    { tone: 'mint', label: 'Won', value: won ? compactMoney(won.amount) : '…', sub: won ? `${won.count} won` : ' ' },
    { tone: 'lilac', label: 'Untracked', value: summary ? String(summary.untracked) : '…', sub: 'links without a stage' },
  ];

  return (
    <div className="min-h-screen bg-apple-gray-50 opp-page">
      <TopNav />
      <main className="max-w-6xl mx-auto px-6 py-6 space-y-5 opp-wrap">
        <header className="opp-ph">
          <span className="opp-ph-ic" aria-hidden="true"><Target className="w-5 h-5" /></span>
          <div className="opp-ph-tx">
            <h1 className="text-2xl font-semibold text-apple-gray-900">Opportunities</h1>
            <p className="text-sm text-apple-gray-500">
              {summary ? opportunitiesSubtitle(summary.open.count, compactMoney(summary.open.amount), summary.stale, staleDays) : <><AiBubbles label="Loading the pipeline" /> Loading the pipeline…</>}
            </p>
          </div>
          <div className="opp-ph-act">
            <IncludePrivateChip value={includePrivate} onChange={setIncludePrivate} />
            <button type="button" className="opp-btn opp-btn-pri" onClick={() => setReviewing(true)} title="Walk through the opportunities that need a look">
              <ClipboardCheck className="w-4 h-4" /> Review{summary?.stale ? ` ${summary.stale}` : ''}
            </button>
            <button type="button" className="opp-btn" onClick={() => { loadSummary(); setReloadKey((k) => k + 1); }} title="Reload the totals and the board">
              <RefreshCw className="w-4 h-4" /> Refresh
            </button>
          </div>
        </header>

        <div className="opp-kpis" aria-label="Pipeline summary">
          {tiles.map((t) => {
            const body = (<><b>{t.value}</b><span>{t.label}</span><small>{t.sub}</small></>);
            return t.to
              ? <Link key={t.label} to={t.to} className={`opp-kpi tone-${t.tone} is-link`}>{body}</Link>
              : <div key={t.label} className={`opp-kpi tone-${t.tone}`}>{body}</div>;
          })}
        </div>

        {/* bx-set-main: the Settings styles of the pipeline views are scoped to it */}
        <div className="bx-set-main opp-views">
        <OpportunitiesSection
          key={staleParam ? 'stale' : 'all'}
          page
          includePrivate={includePrivate}
          reloadKey={reloadKey}
          staleDays={staleDays}
          initialStaleOnly={staleParam}
          onMessage={(m) => { showToast(m.text, m.type); if (m.type === 'success') loadSummary(); }}
        />
        </div>
      </main>
      {reviewing && <PipelineReview includePrivate={includePrivate} staleDays={staleDays} onClose={closeReview} onChanged={loadSummary} />}
    </div>
  );
}
