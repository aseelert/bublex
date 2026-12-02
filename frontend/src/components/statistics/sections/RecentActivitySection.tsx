/**
 * Recent Activity Section
 * =======================
 *
 * Displays top 5 notes and top 5 activities from this week and last week
 * with links to jump directly to them.
 */
import React from 'react';
import { FileText, Calendar, Clock, ExternalLink } from 'lucide-react';
import type { Note, ActionItem } from '../../../types';

interface RecentActivitySectionProps {
  thisWeekNotes: Note[];
  thisWeekActivities: ActionItem[];
  restNotes: Note[];
  restActivities: ActionItem[];
}

export const RecentActivitySection: React.FC<RecentActivitySectionProps> = ({
  thisWeekNotes,
  thisWeekActivities,
  restNotes,
  restActivities,
}) => {
  const formatDate = (dateStr: string) => {
    return new Intl.DateTimeFormat('de-DE', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(dateStr));
  };

  const handleNoteClick = (note: Note) => {
    // Navigate to /?account=X&note=Y
    window.location.href = `/?account=${note.account_id}&note=${note.id}`;
  };

  const handleActivityClick = () => {
    // Navigate to /activity with filter for open/in_progress
    window.location.href = '/activity';
  };

  const renderNotesList = (notes: Note[], title: string) => (
    <div>
      <div className="flex items-center gap-2 mb-3">
        <FileText className="w-4 h-4 text-apple-blue-600" />
        <h4 className="text-sm font-semibold text-apple-gray-700">
          {title} ({notes.length})
        </h4>
      </div>
      
      {notes.length === 0 ? (
        <p className="text-sm text-apple-gray-500 italic">No notes</p>
      ) : (
        <div className="space-y-2">
          {notes.map((note) => (
            <button
              key={note.id}
              onClick={() => handleNoteClick(note)}
              className="w-full text-left p-3 rounded-lg border border-apple-gray-200 hover:border-apple-blue-400 hover:bg-apple-blue-50 transition-all group"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <h5 className="text-sm font-medium text-apple-gray-900 truncate group-hover:text-apple-blue-700">
                      {note.title}
                    </h5>
                    <ExternalLink className="w-3 h-3 text-apple-gray-400 group-hover:text-apple-blue-600 flex-shrink-0" />
                  </div>
                  <div className="flex items-center gap-3 text-xs text-apple-gray-500">
                    <div className="flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      <span>{formatDate(note.created_at)}</span>
                    </div>
                    {note.updated_at !== note.created_at && (
                      <div className="flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>Updated {formatDate(note.updated_at)}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const renderActivitiesList = (activities: ActionItem[], title: string) => (
    <div>
      <div className="flex items-center gap-2 mb-3">
        <Clock className="w-4 h-4 text-success" />
        <h4 className="text-sm font-semibold text-apple-gray-700">
          {title} ({activities.length})
        </h4>
      </div>
      
      {activities.length === 0 ? (
        <p className="text-sm text-apple-gray-500 italic">No action items</p>
      ) : (
        <div className="space-y-2">
          {activities.map((activity) => (
            <button
              key={activity.id}
              onClick={handleActivityClick}
              className="w-full text-left p-3 rounded-lg border border-apple-gray-200 hover:border-success hover:bg-success-light transition-all group"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <h5 className="text-sm font-medium text-apple-gray-900 truncate group-hover:text-success-dark">
                      {activity.title}
                    </h5>
                    <ExternalLink className="w-3 h-3 text-apple-gray-400 group-hover:text-success flex-shrink-0" />
                  </div>
                  <div className="flex items-center gap-3 text-xs text-apple-gray-500">
                    <div className="flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      <span>{formatDate(activity.created_at)}</span>
                    </div>
                    {activity.updated_at !== activity.created_at && (
                      <div className="flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>Updated {formatDate(activity.updated_at)}</span>
                      </div>
                    )}
                  </div>
                  <div className="mt-1">
                    <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-medium ${
                      activity.status === 'completed' ? 'bg-success-light text-success-dark' :
                      activity.status === 'in_progress' ? 'bg-info-light text-info-dark' :
                      activity.status === 'cancelled' ? 'bg-gray-100 text-gray-600' :
                      'bg-warning-light text-warning-dark'
                    }`}>
                      {activity.status.replace('_', ' ')}
                    </span>
                  </div>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
      <h3 className="text-lg font-semibold text-apple-gray-900 mb-4">
        Recent Activity
      </h3>

      {/* This Week */}
      <div className="mb-6">
        <h4 className="text-md font-semibold text-apple-gray-800 mb-3">This Week</h4>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {renderNotesList(thisWeekNotes, 'Latest Notes')}
          {renderActivitiesList(thisWeekActivities, 'Latest Action Items (Open/In Progress)')}
        </div>
      </div>

      {/* Rest (Top 10) */}
      <div>
        <h4 className="text-md font-semibold text-apple-gray-800 mb-3">Rest (Top 10)</h4>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {renderNotesList(restNotes, 'Latest Notes')}
          {renderActivitiesList(restActivities, 'Latest Action Items (Open/In Progress)')}
        </div>
      </div>
    </div>
  );
};