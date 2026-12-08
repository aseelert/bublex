import { useNavigate } from 'react-router-dom';
import { Activity, Award, BarChart3, Calendar, FileText, CheckCircle, Tag, TrendingDown, TrendingUp } from 'lucide-react';
import type { AdvancedStatistics } from '../../../types';
import { ACCOUNT_NAME_CLASS, maskAccountText, useAccountMask } from '../../../utils/account/accountMask';
import { growthLabel } from '../../../utils/statistics/trend';
import { heatLevel } from '../../../utils/statistics/insights';

interface AdvancedChartsSectionProps {
  advancedStats: AdvancedStatistics | null;
}

const QUARTER_SPAN = ['Jan-Mar', 'Apr-Jun', 'Jul-Sep', 'Oct-Dec'];
const DAY_SHORT: Record<string, string> = { Monday: 'Mon', Tuesday: 'Tue', Wednesday: 'Wed', Thursday: 'Thu', Friday: 'Fri', Saturday: 'Sat', Sunday: 'Sun' };

/** Slim, soft versions of the advanced charts. Account heat uses the same lilac scale as the Products heatmap. */
export function AdvancedChartsSection({ advancedStats }: AdvancedChartsSectionProps) {
  const navigate = useNavigate();
  const masked = useAccountMask();
  if (!advancedStats) return null;
  const name = (n: string) => maskAccountText(n, masked);
  const dayMax = Math.max(1, ...advancedStats.notes_by_day_of_week.map((d) => d.count));
  const months = advancedStats.activity_heatmap.filter((m) => m.total > 0);
  const monthMax = Math.max(1, ...advancedStats.activity_heatmap.map((m) => m.total));
  const heat = advancedStats.account_heatmap ?? [];
  const heatMax = Math.max(1, ...heat.map((a) => a.total_activity));
  const engMax = Math.max(1, ...advancedStats.engagement_scores.map((a) => a.engagement_score));
  const quarterMax = Math.max(1, ...advancedStats.quarterly_comparison.map((q) => q.count));
  const tagMax = Math.max(1, ...advancedStats.tags_frequency.map((t) => t.count));

  return (
    <div className="si-stack">
      <div className="si-two">
        <section className="si-card" aria-label="Notes by weekday">
          <header className="si-card-h"><h3><Calendar className="w-4 h-4" aria-hidden="true" /> Notes by weekday</h3><p>Which days you write most.</p></header>
          <div className="si-cols" role="img" aria-label="Notes per weekday">
            {advancedStats.notes_by_day_of_week.map((d) => (
              <span key={d.day} className="si-col" title={`${d.day}: ${d.count}`}>
                <span className="si-col-plot">
                  <i style={{ height: `${Math.max(d.count ? 6 : 2, (d.count / dayMax) * 100)}%` }} className={d.count === dayMax && d.count > 0 ? 'is-top' : ''}><b>{d.count}</b></i>
                </span>
                <small>{DAY_SHORT[d.day] ?? d.day.slice(0, 3)}</small>
              </span>
            ))}
          </div>
        </section>

        <section className="si-card" aria-label="Quarters">
          <header className="si-card-h"><h3><BarChart3 className="w-4 h-4" aria-hidden="true" /> Quarters</h3><p>Notes per calendar quarter this year.</p></header>
          <ul className="si-hist">
            {advancedStats.quarterly_comparison.map((q) => (
              <li key={q.quarter}>
                <span className="si-h-l">{q.quarter} <small>{QUARTER_SPAN[q.quarter_num - 1]}</small></span>
                <span className="si-h-track"><i className="sky" style={{ width: `${(q.count / quarterMax) * 100}%` }} /></span>
                <span className="si-h-n"><b>{q.count}</b></span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {heat.length > 0 && (
        <section className="si-card" aria-label="Account activity heat">
          <header className="si-card-h">
            <h3><Activity className="w-4 h-4" aria-hidden="true" /> Account heat</h3>
            <p>Notes plus activities per account in the period. Darker means busier. Click an account to open it.</p>
          </header>
          <div className="si-heat">
            {heat.map((a) => (
              <button
                key={a.account_id}
                type="button"
                className={`si-hc lv${heatLevel(a.total_activity, heatMax)}`}
                title={`${name(a.account_name)}: ${a.total_activity} (${a.notes_count} notes, ${a.action_items_count} activities)`}
                onClick={() => navigate(`/?account=${a.account_id}`)}
              >
                <b>{a.total_activity}</b>
                <span className={ACCOUNT_NAME_CLASS}>{name(a.account_name)}</span>
                <small><FileText className="w-3 h-3" aria-hidden="true" /> {a.notes_count} <CheckCircle className="w-3 h-3" aria-hidden="true" /> {a.action_items_count}</small>
              </button>
            ))}
          </div>
          <footer className="si-legend" aria-hidden="true"><span>Quieter</span>{[1, 2, 3, 4, 5].map((l) => <i key={l} className={`si-cell lv${l}`} />)}<span>Busier (up to {heatMax})</span></footer>
        </section>
      )}

      {months.length > 0 && (
        <section className="si-card" aria-label="Last 12 months">
          <header className="si-card-h"><h3>Last 12 months</h3><p>Notes per month by type.</p></header>
          <div className="si-mcols" role="img" aria-label="Notes per month by type">
            {advancedStats.activity_heatmap.map((m) => {
              const parts = [
                { k: 'onsite', v: m.onsite, label: 'Onsite' },
                { k: 'online', v: m.online, label: 'Online' },
                { k: 'partner', v: m.partner, label: 'Partner' },
                { k: 'internal', v: m.internal, label: 'Internal' },
              ];
              return (
                <span key={m.month} className="si-mcol" title={`${m.month}: ${m.total} (${parts.map((p) => `${p.label} ${p.v}`).join(', ')})`}>
                  <span className="si-mplot">
                    <b>{m.total || ''}</b>
                    <span className="si-stack-col" style={{ height: `${(m.total / monthMax) * 100}%` }}>
                      {parts.filter((p) => p.v > 0).map((p) => <i key={p.k} className={`t-${p.k}`} style={{ flex: p.v }} />)}
                    </span>
                  </span>
                  <small>{m.month.slice(0, 3)}</small>
                </span>
              );
            })}
          </div>
          <footer className="si-foot"><span><i className="swatch t-onsite" /> Onsite</span><span><i className="swatch t-online" /> Online</span><span><i className="swatch t-partner" /> Partner</span><span><i className="swatch t-internal" /> Internal</span></footer>
        </section>
      )}

      <div className="si-two">
        {advancedStats.engagement_scores.length > 0 && (
          <section className="si-card" aria-label="Account engagement">
            <header className="si-card-h"><h3><Award className="w-4 h-4" aria-hidden="true" /> Engagement</h3><p>Notes plus activities per account.</p></header>
            <ul className="si-hist">
              {advancedStats.engagement_scores.map((a) => (
                <li key={a.account_name}>
                  <span className={`si-h-l ${ACCOUNT_NAME_CLASS}`}>{name(a.account_name)}</span>
                  <span className="si-h-track"><i className="lilac" style={{ width: `${(a.engagement_score / engMax) * 100}%` }} /></span>
                  <span className="si-h-n"><b>{a.engagement_score}</b><small>{a.notes_count} + {a.action_items_count}</small></span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {advancedStats.accounts_with_most_growth.length > 0 && (
          <section className="si-card" aria-label="Account growth">
            <header className="si-card-h"><h3><TrendingUp className="w-4 h-4" aria-hidden="true" /> Growth</h3><p>Second half of the period against the first half.</p></header>
            <ul className="si-grow">
              {advancedStats.accounts_with_most_growth.map((a) => (
                <li key={a.account_name}>
                  <span className={`si-g-n ${ACCOUNT_NAME_CLASS}`}>{name(a.account_name)}</span>
                  <small>{a.previous_count} → {a.recent_count}</small>
                  <span className={`si-chip tone-${a.growth > 0 ? (a.previous_count === 0 ? 'new' : 'up') : a.growth < 0 ? 'down' : 'flat'}`}>
                    {a.growth > 0 ? <TrendingUp className="w-3 h-3" aria-hidden="true" /> : a.growth < 0 ? <TrendingDown className="w-3 h-3" aria-hidden="true" /> : null}
                    {growthLabel(a.previous_count, a.recent_count, a.growth)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {advancedStats.tags_frequency.length > 0 && (
        <section className="si-card" aria-label="Most used tags">
          <header className="si-card-h"><h3><Tag className="w-4 h-4" aria-hidden="true" /> Most used tags</h3><p>Open Trending to see which are rising.</p></header>
          <div className="si-tags">
            {advancedStats.tags_frequency.map((t) => (
              <span key={t.tag} className={`si-tag lv${heatLevel(t.count, tagMax)}`}>{t.tag}<b>{t.count}</b></span>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
