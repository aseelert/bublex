/**
 * Weekly Analysis: smooth curves of notes and activities per week (instead of one fat bar per week),
 * a click on a week opens its seven days, plus a daily calendar and a weekday x hour rhythm.
 * Data: GET /statistics/insights (sections weekly, calendar, rhythm).
 */
import React, { useMemo, useState } from 'react';
import { FileText, ListChecks, CheckCircle2, Timer } from 'lucide-react';
import AiBubbles from '../../common/AiBubbles';
import type { StatisticsInsights } from '../../../services/api/statistics.api';
import { CurveChart, type CurveSeries } from '../insights/CurveChart';
import { ActivityCalendar } from '../insights/ActivityCalendar';
import { RhythmGrid } from '../insights/RhythmGrid';
import { formatDays } from '../../../utils/statistics/insights';

interface Props {
  insights: StatisticsInsights | null;
  loading: boolean;
  error: string | null;
  weeks: number;
  onWeeks: (w: number) => void;
}

type Mode = 'flow' | 'runtime';
const WEEK_CHOICES = [12, 26, 52];
const weekday = (iso: string) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${iso}T00:00:00Z`).getUTCDay()];

export const WeeklyAnalysisTab: React.FC<Props> = ({ insights, loading, error, weeks, onWeeks }) => {
  const [mode, setMode] = useState<Mode>('flow');
  const [picked, setPicked] = useState<number | null>(null);
  const weekly = insights?.weekly ?? [];

  const series: CurveSeries[] = useMemo(() => {
    if (mode === 'runtime') {
      return [{ key: 'median', label: 'Median days to done', color: '#8C6BE0', values: weekly.map((w) => w.median_days), area: true }];
    }
    return [
      { key: 'notes', label: 'Notes', color: '#4F7DE0', values: weekly.map((w) => w.notes), area: true },
      { key: 'created', label: 'Activities created', color: '#E0A33A', values: weekly.map((w) => w.activities_created) },
      { key: 'done', label: 'Activities done', color: '#3FA877', values: weekly.map((w) => w.activities_completed) },
    ];
  }, [weekly, mode]);

  const totals = useMemo(() => ({
    notes: weekly.reduce((s, w) => s + w.notes, 0),
    created: weekly.reduce((s, w) => s + w.activities_created, 0),
    done: weekly.reduce((s, w) => s + w.activities_completed, 0),
    busiest: weekly.reduce<typeof weekly[number] | null>((b, w) => (!b || w.notes + w.activities_created > b.notes + b.activities_created ? w : b), null),
  }), [weekly]);

  const pickedDays = useMemo(() => {
    if (picked === null || !weekly[picked] || !insights?.calendar) return [];
    const start = weekly[picked].week_start;
    const from = Date.parse(`${start}T00:00:00Z`);
    return insights.calendar.days.filter((d) => {
      const t = Date.parse(`${d.date}T00:00:00Z`);
      return t >= from && t < from + 7 * 86400000;
    });
  }, [picked, weekly, insights]);
  const dayMax = Math.max(1, ...pickedDays.map((d) => d.total));

  if (loading && !insights) return <div className="flex items-center justify-center h-64"><AiBubbles variant="field" label="Counting weeks" /></div>;
  if (error && !insights) return <p className="si-empty" role="alert">{error}</p>;
  if (!insights) return null;

  return (
    <div className="si-stack">
      <div className="si-tiles">
        <div className="si-tile tone-sky"><small><FileText className="w-3.5 h-3.5" /> Notes</small><b>{totals.notes}</b><span>in the last {weeks} weeks</span></div>
        <div className="si-tile tone-butter"><small><ListChecks className="w-3.5 h-3.5" /> Activities created</small><b>{totals.created}</b><span>in the last {weeks} weeks</span></div>
        <div className="si-tile tone-mint"><small><CheckCircle2 className="w-3.5 h-3.5" /> Activities done</small><b>{totals.done}</b><span>{totals.created ? `${Math.round((totals.done / totals.created) * 100)}% of those created` : 'none created'}</span></div>
        <div className="si-tile tone-lilac"><small><Timer className="w-3.5 h-3.5" /> Busiest week</small><b>{totals.busiest ? totals.busiest.label : 'n/a'}</b><span>{totals.busiest ? `${totals.busiest.notes} notes, ${totals.busiest.activities_created} activities` : 'no data'}</span></div>
      </div>

      <section className="si-card" aria-label="Weekly curves">
        <header className="si-card-h si-card-row">
          <div><h3>Week by week</h3><p>{mode === 'flow' ? 'Notes written and activities created and finished each week. Click a week for its days.' : 'Median days an activity took, by the week it was completed.'}</p></div>
          <div className="si-ctrl">
            <div className="si-seg" role="group" aria-label="What to show">
              <button type="button" className={mode === 'flow' ? 'is-on' : ''} aria-pressed={mode === 'flow'} onClick={() => setMode('flow')}>Flow</button>
              <button type="button" className={mode === 'runtime' ? 'is-on' : ''} aria-pressed={mode === 'runtime'} onClick={() => setMode('runtime')}>Time to done</button>
            </div>
            <div className="si-seg" role="group" aria-label="Weeks shown">
              {WEEK_CHOICES.map((w) => <button key={w} type="button" className={weeks === w ? 'is-on' : ''} aria-pressed={weeks === w} onClick={() => { setPicked(null); onWeeks(w); }}>{w} w</button>)}
            </div>
          </div>
        </header>
        {weekly.every((w) => !w.notes && !w.activities_created && !w.activities_completed) ? (
          <p className="si-empty">Nothing was written or created in these weeks.</p>
        ) : (
          <CurveChart
            labels={weekly.map((w) => w.label)}
            series={series}
            format={mode === 'runtime' ? formatDays : undefined}
            selected={picked}
            onSelect={(i) => setPicked((p) => (p === i ? null : i))}
            ariaLabel="Weekly notes and activities"
          />
        )}
        {mode === 'flow' && (
          <footer className="si-foot">{series.map((s) => <span key={s.key}><i className="swatch" style={{ background: s.color }} /> {s.label}</span>)}</footer>
        )}
        {picked !== null && weekly[picked] && (
          <div className="si-days" aria-label={`Days of the week of ${weekly[picked].label}`}>
            <h4>Week of {weekly[picked].label}</h4>
            <div className="si-days-grid">
              {pickedDays.map((d) => (
                <div key={d.date} className="si-day" title={`${d.date.slice(8, 10)}.${d.date.slice(5, 7)}.: ${d.notes} notes, ${d.activities} activities created`}>
                  <span className="si-day-bar"><i className="n" style={{ height: `${(d.notes / dayMax) * 100}%` }} /><i className="a" style={{ height: `${(d.activities / dayMax) * 100}%` }} /></span>
                  <b>{d.total}</b><small>{weekday(d.date)}</small>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {insights.calendar && (
        <section className="si-card" aria-label="Daily calendar">
          <header className="si-card-h"><h3>Every day at a glance</h3><p>Notes written plus activities created, one square per day.</p></header>
          <ActivityCalendar days={insights.calendar.days} max={insights.calendar.max} />
        </section>
      )}

      {insights.rhythm && (
        <section className="si-card" aria-label="Weekday and hour rhythm">
          <header className="si-card-h"><h3>When you write</h3><p>Notes by weekday and hour of the day (Berlin time).</p></header>
          <RhythmGrid cells={insights.rhythm.cells} max={insights.rhythm.max} total={insights.rhythm.total} />
        </section>
      )}
    </div>
  );
};
