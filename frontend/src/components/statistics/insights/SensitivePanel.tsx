import { Lock } from 'lucide-react';
import type { StatisticsInsights } from '../../../services/api/statistics.api';
import { ACCOUNT_NAME_CLASS, maskAccountText, useAccountMask } from '../../../utils/account/accountMask';
import { STATE_META, deltaText } from '../../../utils/statistics/insights';

type Sensitive = NonNullable<StatisticsInsights['sensitive']>;

/** Sensitive notes as numbers only: how many, where, how it moves. Never a title or text. */
export function SensitivePanel({ s, windowDays }: { s: Sensitive; windowDays: number }) {
  const masked = useAccountMask();
  const maxMonth = Math.max(1, ...s.by_month.map((m) => m.count));
  const maxAcc = Math.max(1, ...s.by_account.map((a) => a.count));
  const meta = STATE_META[s.state];
  return (
    <section className="si-card si-sens" aria-label="Sensitive notes">
      <header className="si-card-h">
        <h3><Lock className="w-4 h-4" aria-hidden="true" /> Sensitive notes</h3>
        <p>Counts only. Titles and text of sensitive notes never appear in statistics.</p>
      </header>
      <div className="si-sens-top">
        <div className="si-big"><b>{s.total}</b><span>of {s.all_notes} notes ({s.share_pct}%)</span></div>
        <div className={`si-chip tone-${meta.tone}`} title={meta.hint}>{meta.label} {deltaText(s.recent, s.previous)} · {s.recent} in {windowDays} days</div>
      </div>
      {s.total === 0 ? (
        <p className="si-empty">No note is marked sensitive.</p>
      ) : (
        <div className="si-two tight">
          <div>
            <h4>By month</h4>
            <div className="si-months" role="img" aria-label="Sensitive notes created per month">
              {s.by_month.map((m) => (
                <span key={m.month} className="si-m" title={`${m.label}: ${m.count}`}>
                  <i style={{ height: `${Math.max(m.count ? 8 : 2, (m.count / maxMonth) * 100)}%` }} />
                  <small>{m.label}</small>
                </span>
              ))}
            </div>
          </div>
          <div>
            <h4>By account</h4>
            <ul className="si-hist">
              {s.by_account.map((a) => (
                <li key={a.account_id}>
                  <span className={`si-h-l ${ACCOUNT_NAME_CLASS}`}>{maskAccountText(a.name, masked)}</span>
                  <span className="si-h-track"><i className="peach" style={{ width: `${(a.count / maxAcc) * 100}%` }} /></span>
                  <span className="si-h-n"><b>{a.count}</b></span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
