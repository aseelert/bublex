import { Lock } from 'lucide-react';
import type { InsightTrendRow } from '../../../services/api/statistics.api';
import { ACCOUNT_NAME_CLASS, maskAccountText, useAccountMask } from '../../../utils/account/accountMask';
import { deltaText, STATE_META } from '../../../utils/statistics/insights';
import { MiniCurve } from './MiniCurve';

interface Props {
  title: string;
  hint: string;
  rows: InsightTrendRow[];
  windowDays: number;
  /** Rows that name an account are masked like everywhere else. */
  accounts?: boolean;
  onOpen?: (row: InsightTrendRow) => void;
  empty: string;
  locked?: boolean;
}

/** A ranked list of what moved: recent vs the window before, a state chip and a small 8-week curve. */
export function TrendList({ title, hint, rows, windowDays, accounts, onOpen, empty, locked }: Props) {
  const masked = useAccountMask();
  const max = Math.max(1, ...rows.map((r) => Math.max(r.recent, r.previous)));
  return (
    <section className="si-card" aria-label={title}>
      <header className="si-card-h">
        <h3>{title}</h3>
        <p>{hint}</p>
      </header>
      {rows.length === 0 ? (
        <p className="si-empty">{empty}</p>
      ) : (
        <ul className="si-trend">
          {rows.map((r) => {
            const meta = STATE_META[r.state];
            const label = accounts ? maskAccountText(r.name, masked) : r.name;
            const body = (
              <>
                <span className="si-t-name" title={label}><span className={accounts ? ACCOUNT_NAME_CLASS : undefined}>{label}</span>{r.is_competitor && <em className="si-comp">competitor</em>}</span>
                <span className="si-t-bar" aria-hidden="true">
                  <i className="prev" style={{ width: `${(r.previous / max) * 100}%` }} />
                  <i className="now" style={{ width: `${(r.recent / max) * 100}%` }} />
                </span>
                <MiniCurve values={r.spark} className={`tone-${meta.tone}`} />
                <span className="si-t-num"><b>{r.recent}</b><small>vs {r.previous}</small></span>
                <span className={`si-chip tone-${meta.tone}`} title={`${meta.hint} (${windowDays} days)`}>{r.state === 'new' ? 'New' : `${meta.label} ${deltaText(r.recent, r.previous)}`}</span>
              </>
            );
            return (
              <li key={`${r.name}-${r.account_id ?? ''}`}>
                {onOpen ? <button type="button" className="si-t-row" onClick={() => onOpen(r)}>{body}</button> : <div className="si-t-row">{body}</div>}
              </li>
            );
          })}
        </ul>
      )}
      <footer className="si-foot">
        <span><i className="swatch now" /> last {windowDays} days</span>
        <span><i className="swatch prev" /> the {windowDays} days before</span>
        {locked && <span className="si-lock"><Lock className="w-3 h-3" aria-hidden="true" /> sensitive notes are left out</span>}
      </footer>
    </section>
  );
}
