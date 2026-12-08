import { useMemo, useState } from 'react';
import { heatLevel, monthMarks } from '../../../utils/statistics/insights';

interface Day { date: string; notes: number; activities: number; total: number }

const WD = ['Mon', '', 'Wed', '', 'Fri', '', ''];

function ddmmyyyy(iso: string) {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

/** One cell per day, one column per week (Monday on top): how busy each day was, notes plus activities created. */
export function ActivityCalendar({ days, max }: { days: Day[]; max: number }) {
  const [hover, setHover] = useState<Day | null>(null);
  const lead = useMemo(() => (days.length ? (new Date(`${days[0].date}T00:00:00Z`).getUTCDay() + 6) % 7 : 0), [days]);
  const cols = Math.ceil((lead + days.length) / 7);
  const marks = useMemo(() => monthMarks(days), [days]);
  const total = days.reduce((s, d) => s + d.total, 0);
  const busy = days.filter((d) => d.total > 0).length;
  const style = { gridTemplateColumns: `repeat(${cols}, minmax(0, 26px))` };

  return (
    <div className="si-cal">
      <div className="si-readout" aria-live="polite">
        {hover ? (
          <><b>{ddmmyyyy(hover.date)}</b><span>{hover.notes} {hover.notes === 1 ? 'note' : 'notes'}</span><span>{hover.activities} {hover.activities === 1 ? 'activity' : 'activities'} created</span></>
        ) : (
          <span className="si-hint">{total} items on {busy} of {days.length} days. Point at a day to read it.</span>
        )}
      </div>
      <div className="si-cal-wrap">
        <div className="si-cal-wd" aria-hidden="true">{WD.map((w, i) => <span key={i}>{w}</span>)}</div>
        <div className="si-cal-main">
          <div className="si-cal-months" style={style} aria-hidden="true">
            {marks.map((m) => <span key={`${m.label}-${m.col}`} style={{ gridColumn: m.col + 1 }}>{m.label}</span>)}
          </div>
          <div className="si-cal-grid" style={style} role="img" aria-label={`Daily activity calendar: ${total} items on ${busy} days`} onMouseLeave={() => setHover(null)}>
            {Array.from({ length: lead }, (_, i) => <span key={`l${i}`} className="si-cell is-pad" />)}
            {days.map((d) => (
              <span
                key={d.date}
                className={`si-cell lv${heatLevel(d.total, max)}`}
                title={`${ddmmyyyy(d.date)}: ${d.notes} notes, ${d.activities} activities created`}
                onMouseEnter={() => setHover(d)}
              />
            ))}
          </div>
        </div>
      </div>
      <div className="si-legend" aria-hidden="true"><span>Quiet</span>{[0, 1, 2, 3, 4, 5].map((l) => <i key={l} className={`si-cell lv${l}`} />)}<span>Busy (up to {max} a day)</span></div>
    </div>
  );
}
