import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ActionItem } from '../../types';
import {
  countUndated, dueDateAfterDrop, itemsByDay, monthGrid, rangeLabel, shiftAnchor, shortTime, toIsoDay, weekDays,
  type CalendarView,
} from '../../utils/activityCalendar';
import { STATUS_META, isClosed } from './activityUtils';

interface ActivityCalendarProps {
  items: ActionItem[];
  onOpen: (item: ActionItem) => void;
  /** Called when an activity is dropped on another day (YYYY-MM-DD). */
  onMove: (item: ActionItem, day: string) => void;
  accountName: (id: number) => string;
  /** Start in this view; the calendar remembers the choice per browser. */
  initialView?: CalendarView;
  onViewChange?: (view: CalendarView) => void;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Week and month calendar of activities by due date. Drag a chip to another day to change its due date. */
function ActivityCalendar({ items, onOpen, onMove, accountName, initialView = 'month', onViewChange }: ActivityCalendarProps) {
  const [view, setView] = useState<CalendarView>(initialView);
  const [anchor, setAnchor] = useState(() => new Date());
  const [dragId, setDragId] = useState<number | null>(null);
  const [overDay, setOverDay] = useState<string | null>(null);

  const byDay = useMemo(() => itemsByDay(items), [items]);
  const undated = useMemo(() => countUndated(items), [items]);
  const today = toIsoDay(new Date());
  const weeks = useMemo(() => (view === 'month' ? monthGrid(anchor) : [weekDays(anchor)]), [view, anchor]);
  const anchorMonth = anchor.getMonth();

  const changeView = (next: CalendarView) => {
    setView(next);
    onViewChange?.(next);
  };

  const drop = (day: string) => {
    const item = items.find((i) => i.id === dragId);
    setDragId(null);
    setOverDay(null);
    if (item && dueDateAfterDrop(item, day)) onMove(item, day);
  };

  const chip = (item: ActionItem) => {
    const time = shortTime(item.due_time);
    const end = shortTime(item.due_end_time);
    return (
      <button
        key={item.id}
        type="button"
        draggable
        data-testid={`cal-chip-${item.id}`}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', String(item.id));
          e.dataTransfer.effectAllowed = 'move';
          setDragId(item.id);
        }}
        onDragEnd={() => { setDragId(null); setOverDay(null); }}
        onClick={() => onOpen(item)}
        title={`${item.title}\n${accountName(item.account_id)}${time ? `\n${time}${end ? ` - ${end}` : ''}` : ''}`}
        className={`act-cal-chip${isClosed(item.status) ? ' is-done' : ''}${dragId === item.id ? ' is-dragging' : ''}`}
      >
        <span className={`act-cal-dot ${STATUS_META[item.status].dot}`} aria-hidden="true" />
        {time && <span className="act-cal-time">{time}</span>}
        <span className="act-cal-title">{item.title}</span>
      </button>
    );
  };

  return (
    <div className="act-cal" data-testid="activity-calendar" data-view={view}>
      <div className="act-cal-bar">
        <div className="act-cal-nav">
          <button type="button" className="act-cal-btn" aria-label={view === 'month' ? 'Previous month' : 'Previous week'} onClick={() => setAnchor((a) => shiftAnchor(a, view, -1))}>
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button type="button" className="act-cal-btn act-cal-today" onClick={() => setAnchor(new Date())}>Today</button>
          <button type="button" className="act-cal-btn" aria-label={view === 'month' ? 'Next month' : 'Next week'} onClick={() => setAnchor((a) => shiftAnchor(a, view, 1))}>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
        <h2 className="act-cal-range" aria-live="polite">{rangeLabel(anchor, view)}</h2>
        <div className="act-cal-seg" role="group" aria-label="Calendar view">
          {(['week', 'month'] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} className={view === v ? 'is-on' : ''} onClick={() => changeView(v)}>
              {v === 'week' ? 'Week' : 'Month'}
            </button>
          ))}
        </div>
      </div>

      <div className="act-cal-head">{WEEKDAYS.map((d) => <div key={d}>{d}</div>)}</div>
      <div className={`act-cal-grid is-${view}`}>
        {weeks.flat().map((day) => {
          const key = toIsoDay(day);
          const list = byDay.get(key) ?? [];
          const whole = list.filter((i) => !i.due_time);
          const timed = list.filter((i) => i.due_time);
          const outside = view === 'month' && day.getMonth() !== anchorMonth;
          return (
            <div
              key={key}
              data-testid={`cal-day-${key}`}
              className={`act-cal-day${key === today ? ' is-today' : ''}${outside ? ' is-outside' : ''}${overDay === key ? ' is-over' : ''}`}
              onDragOver={(e) => { if (dragId !== null) { e.preventDefault(); setOverDay(key); } }}
              onDragLeave={() => setOverDay((d) => (d === key ? null : d))}
              onDrop={(e) => { e.preventDefault(); drop(key); }}
            >
              <div className="act-cal-num">{day.getDate()}{view === 'week' ? ` ${day.toLocaleDateString(undefined, { month: 'short' })}` : ''}</div>
              {view === 'week' && whole.length > 0 && <div className="act-cal-allday" aria-label="Whole day">{whole.map(chip)}</div>}
              <div className="act-cal-list">{(view === 'week' ? timed : list).map(chip)}</div>
            </div>
          );
        })}
      </div>
      {undated > 0 && <p className="act-cal-note">{undated} activit{undated === 1 ? 'y has' : 'ies have'} no due date and {undated === 1 ? 'is' : 'are'} not shown. Use the list to see {undated === 1 ? 'it' : 'them'}.</p>}
    </div>
  );
}

export default ActivityCalendar;
