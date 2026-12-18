/**
 * ManagerReportPage Component
 * Main page for AI-powered manager report generation and conversation
 */
import { useEffect, useState } from 'react';
import { REVIEW_SUMMARY_KEY, decodeStoredSummary, shortGermanDate } from '../../utils/opportunity/pipelineReview';
import TopNav from '../common/TopNav';
import WeekReviewCard from '../week-review/WeekReviewCard';
import type { WeekReview } from '../../services/api/week-review.api';
import FilterPanel from './FilterPanel';
import ManagerReportChat, { findReportDocIndex } from './ManagerReportChat';
import ManagerReportDocument from './ManagerReportDocument';
import { useManagerReport } from './useManagerReport';
import { exportManagerReport } from '../../services/api/manager-report.api';
import { AlertCircle, Building2, CalendarRange, CheckCircle2, Circle, FileText } from 'lucide-react';
import { showToast } from '../common/Toast';
import { appStorage } from '../../utils/storage';

export default function ManagerReportPage() {
  const {
    filters,
    reportData,
    messages,
    loading,
    error,
    setFilters,
    generateReport,
    sendMessage,
    resetReport,
    chatting,
    stopChat,
    stoppedQuestion,
  } = useManagerReport();

  // Pipeline review saved from /opportunities (localStorage): offered as a chip, no backend involved.
  const [review] = useState(() => decodeStoredSummary(appStorage.getItem(REVIEW_SUMMARY_KEY)));
  const [reviewShown, setReviewShown] = useState(false);

  // "Use as start for the report" (week in review): set the period, generate the report, then hand the numbers to the chat.
  const [weekStart, setWeekStart] = useState<{ start: string; end: string; text: string; phase: 'generate' | 'send' } | null>(null);
  const startFromWeek = (week: WeekReview, text: string) => {
    resetReport();
    setFilters({ ...filters, dateRange: { start: week.period.start, end: week.period.end } });
    setWeekStart({ start: week.period.start, end: week.period.end, text, phase: 'generate' });
  };
  useEffect(() => {
    if (weekStart?.phase === 'generate' && filters.dateRange.start === weekStart.start && filters.dateRange.end === weekStart.end) {
      setWeekStart({ ...weekStart, phase: 'send' });
      void generateReport();
    }
  }, [weekStart, filters.dateRange.start, filters.dateRange.end]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (weekStart?.phase === 'send' && reportData && !loading) {
      const text = weekStart.text;
      setWeekStart(null);
      void sendMessage(`Start the report with this week in review and build on it:\n${text}`);
    }
  }, [weekStart, reportData, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-generate report on mount if filters are set
  useEffect(() => {
    // Check if we have valid filters (not default)
    const hasCustomFilters = filters.accountIds.length > 0;
    if (hasCustomFilters && !reportData && messages.length === 0) {
      generateReport();
    }
  }, []); // Only run on mount

  const handleExport = async () => {
    if (!reportData) return;

    try {
      // Build conversation history as markdown
      const conversationHistory = messages
        .filter((m) => m.role !== 'system')
        .map((m) => {
          const role = m.role === 'user' ? '**You**' : '**AI Assistant**';
          return `${role}:\n${m.content}\n`;
        })
        .join('\n---\n\n');

      const blob = await exportManagerReport(reportData, conversationHistory);
      
      // Create download link
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `manager-report-${filters.dateRange.start}-to-${filters.dateRange.end}.md`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (err) {
      console.error('Failed to export report:', err);
      showToast('Failed to export report. Please try again.', 'error');
    }
  };

  const docIndex = findReportDocIndex(messages);

  const handleGenerateReport = async () => {
    resetReport();
    await generateReport();
  };

  return (
    <div className="mr-page h-screen flex flex-col bg-apple-gray-50">
      {/* Top Navigation */}
      <TopNav
        filters={{
          personIds: [],
          search: '',
          onlyWithNotes: false,
          maskNames: false,
        }}
        onFiltersChange={() => {}}
      />

      <WeekReviewCard onUseAsStart={startFromWeek} busy={loading} />

      {/* Main Content */}
      <div className="mr-body flex-1 flex overflow-hidden">
        {/* Left Panel: Filters */}
        <FilterPanel
          filters={filters}
          onFiltersChange={setFilters}
          onGenerate={handleGenerateReport}
          loading={loading}
        />

        {/* Middle: report document */}
        <ManagerReportDocument
          content={docIndex >= 0 ? messages[docIndex].content : null}
          reportData={reportData}
          loading={loading}
          onExport={reportData ? handleExport : undefined}
        />

        {/* Right Panel: Chat */}
        <div className="mr-right flex-1 flex flex-col overflow-hidden">
          {/* Error Display */}
          {error && (
            <div className="mx-6 mt-5 p-4 bg-error-light border border-error rounded-xl flex items-start gap-3 flex-shrink-0">
              <AlertCircle className="w-5 h-5 text-error flex-shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-semibold text-error-dark mb-1">Error</h4>
                <p className="text-sm text-error-dark">{error}</p>
              </div>
            </div>
          )}

          {/* Report summary */}
          {reportData && (
            <div className="mx-6 mt-5 flex-shrink-0">
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                {[
                  {
                    label: 'Period',
                    icon: CalendarRange,
                    tone: 'bg-purple-100 text-purple-600',
                    value: `${new Date(reportData.period.start + 'T00:00:00').toLocaleDateString()} – ${new Date(
                      reportData.period.end + 'T23:59:59'
                    ).toLocaleDateString()}`,
                    small: true,
                  },
                  { label: 'Accounts', icon: Building2, tone: 'bg-blue-100 text-blue-600', value: reportData.summary.accounts_count },
                  { label: 'Notes', icon: FileText, tone: 'bg-amber-100 text-amber-600', value: reportData.summary.total_notes },
                  { label: 'Open actions', icon: Circle, tone: 'bg-orange-100 text-orange-600', value: reportData.summary.total_action_items_open },
                  { label: 'Completed', icon: CheckCircle2, tone: 'bg-green-100 text-green-600', value: reportData.summary.total_action_items_completed },
                ].map(({ label, icon: Icon, tone, value, small }) => (
                  <div
                    key={label}
                    className={`flex items-center gap-3 px-4 py-3 rounded-xl border border-apple-gray-200 bg-surface ${
                      small ? 'col-span-2 lg:col-span-1' : ''
                    }`}
                  >
                    <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${tone}`}>
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div
                        className={`font-semibold text-apple-gray-900 leading-none ${small ? 'text-sm' : 'text-2xl'}`}
                        title={String(value)}
                      >
                        {value}
                      </div>
                      <div className="text-xs text-apple-gray-600 mt-1 truncate">{label}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {review && (
            <div className="mx-6 mt-3 flex-shrink-0 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={loading || !reportData}
                onClick={() => sendMessage(`Include this pipeline review in the report and mention it in your answer:\n${review.text}`)}
                className="px-3 py-1.5 rounded-full text-xs font-semibold bg-apple-gray-100 hover:bg-apple-gray-200 disabled:opacity-50"
                title={reportData ? 'Send the review to the report chat' : 'Generate the report first'}
              >
                Include pipeline review from {shortGermanDate(review.date)}
              </button>
              <button type="button" className="text-xs text-apple-gray-500 underline" onClick={() => setReviewShown((v) => !v)}>
                {reviewShown ? 'Hide text' : 'Show text'}
              </button>
              {reviewShown && (
                <pre className="w-full whitespace-pre-wrap text-xs p-3 rounded-xl bg-apple-gray-100 select-all">{review.text}</pre>
              )}
            </div>
          )}

          {/* Chat Interface */}
          <div className="mr-chatwrap flex-1 min-h-0">
            <ManagerReportChat
              messages={messages}
              loading={loading}
              filters={filters}
              reportData={reportData}
              onSendMessage={sendMessage}
              onStop={chatting ? stopChat : undefined}
              restoreInput={stoppedQuestion}
              docIndex={docIndex}
            />
          </div>
        </div>
      </div>
    </div>
  );
}