import { AlertTriangle, CalendarClock, CheckCircle2, Circle, Clock } from 'lucide-react';
import type { ActionItem, ActionItemStatus } from '../../types';
import { isDueThisWeek, isOverdue } from './activityUtils';

export type DueFilter = 'overdue' | 'week' | null;

interface ActivityStatsProps {
  items: ActionItem[];
  filterStatuses: ActionItemStatus[];
  dueFilter: DueFilter;
  onToggleStatus: (status: ActionItemStatus) => void;
  onDueFilter: (filter: DueFilter) => void;
}

interface Tile {
  key: string;
  label: string;
  count: number;
  icon: typeof Circle;
  tone: string;
  active: boolean;
  onClick: () => void;
}

/** Clickable summary strip: shows the state of the work at a glance and doubles as quick filters. */
function ActivityStats({ items, filterStatuses, dueFilter, onToggleStatus, onDueFilter }: ActivityStatsProps) {
  const count = (status: ActionItemStatus) => items.filter((i) => i.status === status).length;

  const tiles: Tile[] = [
    {
      key: 'overdue',
      label: 'Overdue',
      count: items.filter(isOverdue).length,
      icon: AlertTriangle,
      tone: 'red',
      active: dueFilter === 'overdue',
      onClick: () => onDueFilter(dueFilter === 'overdue' ? null : 'overdue'),
    },
    {
      key: 'week',
      label: 'Due this week',
      count: items.filter(isDueThisWeek).length,
      icon: CalendarClock,
      tone: 'amber',
      active: dueFilter === 'week',
      onClick: () => onDueFilter(dueFilter === 'week' ? null : 'week'),
    },
    {
      key: 'open',
      label: 'Open',
      count: count('open'),
      icon: Circle,
      tone: 'blue',
      active: filterStatuses.includes('open'),
      onClick: () => onToggleStatus('open'),
    },
    {
      key: 'in_progress',
      label: 'In progress',
      count: count('in_progress'),
      icon: Clock,
      tone: 'orange',
      active: filterStatuses.includes('in_progress'),
      onClick: () => onToggleStatus('in_progress'),
    },
    {
      key: 'completed',
      label: 'Completed',
      count: count('completed'),
      icon: CheckCircle2,
      tone: 'green',
      active: filterStatuses.includes('completed'),
      onClick: () => onToggleStatus('completed'),
    },
  ];

  // Full class names so Tailwind can see them.
  const toneClasses: Record<string, { icon: string; active: string; number: string }> = {
    red: { icon: 'bg-red-100 text-red-600', active: 'border-red-400 ring-1 ring-red-300', number: 'text-red-600' },
    amber: { icon: 'bg-amber-100 text-amber-600', active: 'border-amber-400 ring-1 ring-amber-300', number: 'text-amber-600' },
    blue: { icon: 'bg-blue-100 text-blue-600', active: 'border-blue-400 ring-1 ring-blue-300', number: 'text-blue-600' },
    orange: { icon: 'bg-orange-100 text-orange-600', active: 'border-orange-400 ring-1 ring-orange-300', number: 'text-orange-600' },
    green: { icon: 'bg-green-100 text-green-600', active: 'border-green-400 ring-1 ring-green-300', number: 'text-green-600' },
  };

  return (
    <div className="grid grid-cols-2 md:grid-cols-5 gap-3 act-stats">
      {tiles.map((tile) => {
        const t = toneClasses[tile.tone];
        const Icon = tile.icon;
        const dimmed = tile.count === 0 && !tile.active;
        return (
          <button
            key={tile.key}
            type="button"
            onClick={tile.onClick}
            aria-pressed={tile.active}
            className={`act-stat act-stat-${tile.tone} flex items-center gap-3 px-4 py-3 rounded-xl border bg-surface text-left transition-all hover:shadow-md ${
              tile.active ? t.active : 'border-apple-gray-200'
            } ${dimmed ? 'opacity-60' : ''}`}
          >
            <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${t.icon}`}>
              <Icon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className={`text-2xl font-semibold leading-none ${tile.count > 0 ? t.number : 'text-apple-gray-400'}`}>
                {tile.count}
              </div>
              <div className="text-xs text-apple-gray-600 mt-1 truncate">{tile.label}</div>
            </div>
          </button>
        );
      })}
    </div>
  );
}

export default ActivityStats;
