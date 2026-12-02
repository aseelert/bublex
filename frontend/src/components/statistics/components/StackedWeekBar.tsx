import { MapPin, Phone, MessageSquare, Handshake } from 'lucide-react';

interface StackedWeekBarProps {
  week: {
    week_label: string;
    total_notes?: number;
    customer_calls?: number;
    onsite_visits?: number;
    partner_meetings?: number;
    internal?: number;
    is_current_week?: boolean;
  };
}

export const StackedWeekBar: React.FC<StackedWeekBarProps> = ({ week }) => {
  const total = week.total_notes || 0;
  const calls = week.customer_calls || 0;
  const visits = week.onsite_visits || 0;
  const partners = week.partner_meetings || 0;
  const internal = week.internal || 0;

  const callsPercent = total > 0 ? (calls / total) * 100 : 0;
  const visitsPercent = total > 0 ? (visits / total) * 100 : 0;
  const partnersPercent = total > 0 ? (partners / total) * 100 : 0;
  const internalPercent = total > 0 ? (internal / total) * 100 : 0;

  return (
    <div className={`space-y-2 p-3 rounded-lg ${week.is_current_week ? 'bg-apple-blue-50' : ''}`}>
      <div className="flex items-center justify-between text-sm">
        <div className="flex items-center gap-2">
          <span className="text-apple-gray-700 font-medium">{week.week_label}</span>
          {week.is_current_week && (
            <span className="px-2 py-0.5 text-xs font-medium bg-apple-blue-600 text-white rounded">Current</span>
          )}
        </div>
        <span className="text-apple-gray-900 font-semibold">Total: {total}</span>
      </div>
      <div className="flex w-full h-8 rounded-lg overflow-hidden bg-apple-gray-200">
        {visits > 0 && (
          <div className="bg-success-light flex items-center justify-center text-white text-xs font-medium" style={{ width: `${visitsPercent}%` }} title={`Onsite: ${visits}`}>
            {visitsPercent > 15 && visits}
          </div>
        )}
        {calls > 0 && (
          <div className="bg-apple-blue-500 flex items-center justify-center text-white text-xs font-medium" style={{ width: `${callsPercent}%` }} title={`Calls: ${calls}`}>
            {callsPercent > 15 && calls}
          </div>
        )}
        {partners > 0 && (
          <div className="bg-techsales-light flex items-center justify-center text-white text-xs font-medium" style={{ width: `${partnersPercent}%` }} title={`Partners: ${partners}`}>
            {partnersPercent > 15 && partners}
          </div>
        )}
        {internal > 0 && (
          <div className="bg-apple-gray-500 flex items-center justify-center text-white text-xs font-medium" style={{ width: `${internalPercent}%` }} title={`Internal: ${internal}`}>
            {internalPercent > 15 && internal}
          </div>
        )}
      </div>
      <div className="flex items-center justify-between text-xs text-apple-gray-600">
        <div className="flex items-center gap-1"><MapPin className="w-3 h-3 text-success" /><span>{visits}</span></div>
        <div className="flex items-center gap-1"><Phone className="w-3 h-3 text-apple-blue-600" /><span>{calls}</span></div>
        <div className="flex items-center gap-1"><Handshake className="w-3 h-3 text-techsales" /><span>{partners}</span></div>
        <div className="flex items-center gap-1"><MessageSquare className="w-3 h-3 text-apple-gray-600" /><span>{internal}</span></div>
      </div>
    </div>
  );
};