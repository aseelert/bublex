/**
 * Account Performance → "Activity per account": one row per account with a slim stacked bar (meeting types of its
 * notes, other notes, activities) and the numbers, sortable, the top 15 or all. Same card look as the other tabs
 * (si-card); the numbers sit left of the floating AI bubble's corner. Click a row to open the account.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AccountStatisticsResponse } from '../../../types';
import { ACCOUNT_NAME_CLASS } from '../../../utils/account/accountMask';
import { accountActivityRows, SEGMENTS, type AccountSort } from '../../../utils/statistics/accountActivity';

const TOP = 15;

export function AccountActivitySection({ accountStats }: { accountStats: AccountStatisticsResponse | null }) {
  const navigate = useNavigate();
  const [sort, setSort] = useState<AccountSort>('total');
  const [all, setAll] = useState(false);
  const rows = useMemo(() => accountActivityRows(accountStats?.accounts ?? [], sort), [accountStats, sort]);
  if (!accountStats) return null;
  const shown = all ? rows : rows.slice(0, TOP);
  const max = Math.max(1, ...rows.map((r) => r.total));
  const sum = (k: 'notes' | 'activities' | 'total') => rows.reduce((s, r) => s + r[k], 0);

  return (
    <div className="si-stack">
      <div className="si-bar">
        <p className="si-lede"><b>{rows.length}</b> accounts with notes or activities · {sum('notes')} notes · {sum('activities')} activities</p>
        <div className="si-seg" role="group" aria-label="Sort by">
          {([['total', 'Total'], ['notes', 'Notes'], ['activities', 'Activities']] as [AccountSort, string][]).map(([k, label]) => (
            <button key={k} type="button" className={sort === k ? 'is-on' : ''} aria-pressed={sort === k} onClick={() => setSort(k)}>{label}</button>
          ))}
        </div>
      </div>
      <section className="si-card" aria-label="Activity per account" data-testid="account-activity">
        <header className="si-card-h">
          <h3>Activity per account</h3>
          <p>Notes by meeting type and activities. The longest bar is the busiest account.</p>
        </header>
        {rows.length === 0 ? (
          <p className="si-empty">No account has notes or activities in this period.</p>
        ) : (
          <>
            <div className="si-acc-row si-acc-head" aria-hidden="true">
              <span>Account</span><span /><span>Notes</span><span>Activities</span><span>Total</span>
            </div>
            <ul className="si-acc">
              {shown.map((r) => (
                <li key={r.id}>
                  <button type="button" className="si-acc-row" onClick={() => navigate(`/?account=${r.id}`)}
                    title={`${r.name}: ${r.parts.filter((p) => p.value).map((p) => `${SEGMENTS.find((s) => s.key === p.key)?.label} ${p.value}`).join(', ')}`}>
                    <span className={`si-acc-name ${ACCOUNT_NAME_CLASS}`}>{r.name}</span>
                    <span className="si-acc-bar" aria-hidden="true">
                      <span className="si-acc-fill" style={{ width: `${(r.total / max) * 100}%` }}>
                        {r.parts.map((p) => p.value > 0 && (
                          <i key={p.key} style={{ flexGrow: p.value, background: SEGMENTS.find((s) => s.key === p.key)?.color }} />
                        ))}
                      </span>
                    </span>
                    <span className="si-acc-num">{r.notes}</span>
                    <span className="si-acc-num">{r.activities}</span>
                    <span className="si-acc-num is-total">{r.total}</span>
                  </button>
                </li>
              ))}
            </ul>
            {rows.length > TOP && (
              <button type="button" className="si-more" onClick={() => setAll((v) => !v)} aria-expanded={all}>
                {all ? `Show the top ${TOP}` : `Show all ${rows.length} accounts`}
              </button>
            )}
          </>
        )}
        <footer className="si-foot">
          {SEGMENTS.map((s) => <span key={s.key}><i className="swatch" style={{ background: s.color }} />{s.label}</span>)}
        </footer>
      </section>
    </div>
  );
}
