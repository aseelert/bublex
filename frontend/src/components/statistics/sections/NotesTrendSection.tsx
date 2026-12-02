import { Calendar } from 'lucide-react';
import type { NotesStatistics } from '../../../types';

interface NotesTrendSectionProps {
  notesStats: NotesStatistics | null;
}

export function NotesTrendSection({ notesStats }: NotesTrendSectionProps) {
  if (!notesStats) return null;

  const byMonth = notesStats.by_month.filter((m) => m.count > 0);
  const maxCount = Math.max(...notesStats.by_month.map((m) => m.count), 1);

  return (
    <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
      <h3 className="text-lg font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
        <Calendar className="w-5 h-5" />
        6-Month Trend
      </h3>
      <div className="space-y-3">
        {byMonth.map((month, index) => {
          const percentage = (month.count / maxCount) * 100;
          return (
            <div key={index} className="space-y-1">
              <div className="flex items-center justify-between text-sm">
                <span className="text-apple-gray-700 font-medium">{month.label}</span>
                <span className="font-semibold text-apple-gray-900">{month.count}</span>
              </div>
              <div className="w-full bg-apple-gray-100 rounded-full h-2">
                <div
                  className="bg-apple-blue-600 h-2 rounded-full transition-all duration-300"
                  style={{ width: `${percentage}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
