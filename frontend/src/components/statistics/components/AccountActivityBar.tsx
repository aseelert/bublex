import { MapPin, Phone, MessageSquare, CheckCircle, FileText, Users } from 'lucide-react';

interface AccountActivityBarProps {
  account: {
    account_name: string;
    total_notes: number;
    customer_calls: number;
    onsite_visits: number;
    internal_discussions: number;
    partner_meetings: number;
    action_items: number;
    total_activities: number;
  };
  maxTotal: number;
}

export const AccountActivityBar: React.FC<AccountActivityBarProps> = ({ account, maxTotal }) => {
  const total = account.total_activities;
  
  // Calculate percentages relative to the maximum account (100%)
  const barWidthPercent = maxTotal > 0 ? (total / maxTotal) * 100 : 0;
  
  // Within the bar, calculate the distribution of activities
  const callsPercent = total > 0 ? (account.customer_calls / total) * 100 : 0;
  const visitsPercent = total > 0 ? (account.onsite_visits / total) * 100 : 0;
  const partnerPercent = total > 0 ? (account.partner_meetings / total) * 100 : 0;
  const internalPercent = total > 0 ? (account.internal_discussions / total) * 100 : 0;
  const actionItemsPercent = total > 0 ? (account.action_items / total) * 100 : 0;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-sm">
        <span className="text-apple-gray-900 font-medium truncate flex-1">{account.account_name}</span>
        <div className="flex items-center gap-3 text-xs text-apple-gray-600">
          <span className="flex items-center gap-1"><FileText className="w-3 h-3" /> {account.total_notes}</span>
          <span className="flex items-center gap-1"><CheckCircle className="w-3 h-3" /> {account.action_items}</span>
          <span className="font-semibold text-apple-gray-900">{total}</span>
        </div>
      </div>
      <div className="w-full bg-apple-gray-100 rounded-lg h-6 relative">
        <div
          className="flex h-6 rounded-lg overflow-hidden"
          style={{ width: `${barWidthPercent}%` }}
        >
          {account.onsite_visits > 0 && (
            <div className="bg-meeting-onsite flex items-center justify-center text-white text-xs" style={{ width: `${visitsPercent}%` }} title={`Onsite: ${account.onsite_visits}`}>
              {visitsPercent > 10 && account.onsite_visits}
            </div>
          )}
          {account.customer_calls > 0 && (
            <div className="bg-meeting-online flex items-center justify-center text-white text-xs" style={{ width: `${callsPercent}%` }} title={`Calls: ${account.customer_calls}`}>
              {callsPercent > 10 && account.customer_calls}
            </div>
          )}
          {account.partner_meetings > 0 && (
            <div className="bg-meeting-partner flex items-center justify-center text-white text-xs" style={{ width: `${partnerPercent}%` }} title={`Partner: ${account.partner_meetings}`}>
              {partnerPercent > 10 && account.partner_meetings}
            </div>
          )}
          {account.internal_discussions > 0 && (
            <div className="bg-meeting-internal flex items-center justify-center text-white text-xs" style={{ width: `${internalPercent}%` }} title={`Internal: ${account.internal_discussions}`}>
              {internalPercent > 10 && account.internal_discussions}
            </div>
          )}
          {account.action_items > 0 && (
            <div className="bg-warning flex items-center justify-center text-white text-xs" style={{ width: `${actionItemsPercent}%` }} title={`Action Items: ${account.action_items}`}>
              {actionItemsPercent > 10 && account.action_items}
            </div>
          )}
        </div>
      </div>
      <div className="flex items-center justify-between text-xs text-apple-gray-600">
        <div className="flex items-center gap-1"><MapPin className="w-3 h-3 text-meeting-onsite" /><span>{account.onsite_visits}</span></div>
        <div className="flex items-center gap-1"><Phone className="w-3 h-3 text-meeting-online" /><span>{account.customer_calls}</span></div>
        <div className="flex items-center gap-1"><Users className="w-3 h-3 text-meeting-partner" /><span>{account.partner_meetings}</span></div>
        <div className="flex items-center gap-1"><MessageSquare className="w-3 h-3 text-meeting-internal" /><span>{account.internal_discussions}</span></div>
        <div className="flex items-center gap-1"><CheckCircle className="w-3 h-3 text-warning" /><span>{account.action_items}</span></div>
      </div>
    </div>
  );
};