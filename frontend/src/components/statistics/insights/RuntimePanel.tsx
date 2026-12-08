import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ACCOUNT_NAME_CLASS, maskAccountText, useAccountMask } from '../../../utils/account/accountMask';
import type { StatisticsInsights } from '../../../services/api/statistics.api';
import { formatDays, ganttLayout } from '../../../utils/statistics/insights';

type Runtime = NonNullable<StatisticsInsights['runtime']>;

function Histogram({ rows, tone }: { rows: Array<{ label: string; count: number }>; tone: string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  const total = rows.reduce((s, r) => s + r.count, 0);
  return (
    <ul className="si-hist">
      {rows.map((r) => (
        <li key={r.label}>
          <span className="si-h-l">{r.label}</span>
          <span className="si-h-track"><i className={tone} style={{ width: `${(r.count / max) * 100}%` }} /></span>
          <span className="si-h-n"><b>{r.count}</b><small>{total ? `${Math.round((r.count / total) * 100)}%` : '0%'}</small></span>
        </li>
      ))}
    </ul>
  );
}

const ddmm = (iso: string | null) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.` : '');

/** How long activities take from open to done, how old the open ones are, and a gantt of both. */
export function RuntimePanel({ rt }: { rt: Runtime }) {
  const masked = useAccountMask();
  const layout = useMemo(() => ganttLayout(rt.gantt, rt.today), [rt]);
  const openRows = rt.gantt.map((g, i) => ({ g, bar: layout.bars[i] }));

  return (
    <div className="si-stack">
      <div className="si-tiles">
        <div className="si-tile tone-sky"><small>Typical time to done</small><b>{formatDays(rt.median_days)}</b><span>median of {rt.completed} completed</span></div>
        <div className="si-tile tone-lilac"><small>Slowest 10%</small><b>{formatDays(rt.p90_days)}</b><span>or longer (90th percentile)</span></div>
        <div className="si-tile tone-mint"><small>Done by the due date</small><b>{rt.on_time_pct === null ? 'n/a' : `${rt.on_time_pct}%`}</b><span>{rt.with_due_date} completed with a due date</span></div>
        <div className="si-tile tone-butter"><small>Open now</small><b>{rt.open}</b><span>{rt.overdue} overdue, median age {formatDays(rt.open_median_age_days)}</span></div>
      </div>

      <div className="si-two">
        <section className="si-card" aria-label="Time from open to done">
          <header className="si-card-h"><h3>From open to done</h3><p>How long completed activities took, from creation to completion.</p></header>
          {rt.completed ? <Histogram rows={rt.buckets} tone="sky" /> : <p className="si-empty">No completed activities yet.</p>}
        </section>
        <section className="si-card" aria-label="Age of open activities">
          <header className="si-card-h"><h3>How old is the open work</h3><p>Days since each open or in-progress activity was created.</p></header>
          {rt.open ? <Histogram rows={rt.open_age_buckets} tone="butter" /> : <p className="si-empty">Nothing open. Nice.</p>}
        </section>
      </div>

      <section className="si-card" aria-label="Gantt of activities">
        <header className="si-card-h">
          <h3>Timeline of open and recent activities</h3>
          <p>Each bar runs from creation to completion (or to today while open). A red tail is time past the due date; a diamond marks the due date.</p>
        </header>
        {openRows.length === 0 ? (
          <p className="si-empty">No activities to show.</p>
        ) : (
          <div className="si-gantt">
            <div className="si-g-axis" aria-hidden="true">
              <span className="si-g-name" />
              <span className="si-g-track">{layout.ticks.map((t) => <em key={t.at} style={{ left: `${t.at}%` }}>{t.label}</em>)}</span>
            </div>
            {openRows.map(({ g, bar }) => (
              <div key={g.id} className={`si-g-row${g.status === 'completed' ? ' is-done' : ''}`}>
                <Link className="si-g-name" to={`/activity?activity=${g.id}`} title={`${g.title} · ${maskAccountText(g.account_name, masked)}`}>
                  <span>{g.title}</span>
                  <small className={ACCOUNT_NAME_CLASS}>{maskAccountText(g.account_name, masked)}</small>
                </Link>
                <span className="si-g-track" title={`${ddmm(g.created)} to ${g.completed ? ddmm(g.completed) : 'today'}${g.due ? `, due ${ddmm(g.due)}` : ''}`}>
                  <i className="si-g-today" style={{ left: `${layout.today}%` }} aria-hidden="true" />
                  <i className={`si-g-bar ${g.status === 'completed' ? 'done' : g.status === 'in_progress' ? 'doing' : 'open'}`} style={{ left: `${bar.left}%`, width: `${bar.width}%` }}>
                    {bar.lateFrom !== null && <b className="si-g-late" style={{ left: `${((bar.lateFrom - bar.left) / bar.width) * 100}%` }} />}
                  </i>
                  {bar.due !== null && <i className={`si-g-due${g.overdue ? ' is-late' : ''}`} style={{ left: `${bar.due}%` }} aria-hidden="true" />}
                </span>
              </div>
            ))}
            <div className="si-foot">
              <span><i className="swatch open" /> open</span><span><i className="swatch doing" /> in progress</span><span><i className="swatch done" /> done</span>
              <span><i className="swatch late" /> past due</span><span><i className="si-g-today inline" /> today</span>
            </div>
          </div>
        )}
      </section>

      {rt.slowest_accounts.length > 0 && (
        <section className="si-card" aria-label="Slowest accounts">
          <header className="si-card-h"><h3>Where work takes longest</h3><p>Median days to done per account (accounts with at least 2 completed activities).</p></header>
          <ul className="si-hist">
            {rt.slowest_accounts.map((a) => {
              const max = Math.max(1, ...rt.slowest_accounts.map((x) => x.median_days));
              return (
                <li key={a.account_id}>
                  <span className={`si-h-l ${ACCOUNT_NAME_CLASS}`}>{maskAccountText(a.name, masked)}</span>
                  <span className="si-h-track"><i className="lilac" style={{ width: `${(a.median_days / max) * 100}%` }} /></span>
                  <span className="si-h-n"><b>{formatDays(a.median_days)}</b><small>{a.count} done</small></span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
