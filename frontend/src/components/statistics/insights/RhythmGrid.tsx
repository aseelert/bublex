import { useMemo, useState } from 'react';
import { heatLevel } from '../../../utils/statistics/insights';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** Weekday x hour of the day when notes are created: when do you actually write things down? */
export function RhythmGrid({ cells, max, total }: { cells: Array<{ dow: number; hour: number; count: number }>; max: number; total: number }) {
  const [hover, setHover] = useState<{ dow: number; hour: number; count: number } | null>(null);
  const map = useMemo(() => new Map(cells.map((c) => [`${c.dow}-${c.hour}`, c.count])), [cells]);
  const best = useMemo(() => cells.reduce<typeof cells[number] | null>((b, c) => (!b || c.count > b.count ? c : b), null), [cells]);

  return (
    <div className="si-rhythm">
      <div className="si-readout" aria-live="polite">
        {hover ? (
          <><b>{DAYS[hover.dow]} {hh(hover.hour)}</b><span>{hover.count} {hover.count === 1 ? 'note' : 'notes'}</span></>
        ) : best ? (
          <span className="si-hint">Busiest slot: {DAYS[best.dow]} around {hh(best.hour)} ({best.count} of {total} notes).</span>
        ) : (
          <span className="si-hint">No notes in this period.</span>
        )}
      </div>
      <div className="si-rh-grid" role="img" aria-label="Notes by weekday and hour" onMouseLeave={() => setHover(null)}>
        <div className="si-rh-row si-rh-head" aria-hidden="true">
          <span className="si-rh-d" />
          {Array.from({ length: 24 }, (_, h) => <span key={h} className="si-rh-h">{h % 3 === 0 ? h : ''}</span>)}
        </div>
        {DAYS.map((d, dow) => (
          <div key={d} className="si-rh-row">
            <span className="si-rh-d" aria-hidden="true">{d}</span>
            {Array.from({ length: 24 }, (_, h) => {
              const count = map.get(`${dow}-${h}`) ?? 0;
              return <i key={h} className={`si-cell lv${heatLevel(count, max)}`} title={`${d} ${hh(h)}: ${count} notes`} onMouseEnter={() => setHover({ dow, hour: h, count })} />;
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
