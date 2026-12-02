import { Mic, Sparkles } from 'lucide-react';
import type { NoteImage } from '../../services/api/images.api';
import type { ContextAttachment } from '../../services/api/ai-operations.api';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';

/**
 * Transcript + AI-context indicators for a file attachment.
 *
 * `AttachmentAiBadges` says whether the file is a transcript and whether it feeds the
 * AI summary (with the reason on hover). `TranscriptToggle` lets the user mark or
 * unmark a transcript. Hidden entirely when the feature is switched off in Admin.
 */
export function AttachmentAiBadges({ file, className = '' }: { file: NoteImage; className?: string }) {
  const featureEnabled = useFeatureFlags();
  if (!featureEnabled('transcript_context') || file.kind !== 'file') return null;
  const inSummary = !!file.ai_context?.in_summary;
  const unsupported = file.ai_context?.supported === false; // file type the summary never reads (csv, xlsx...)
  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      {file.is_transcript && (
        <span
          className="inline-flex items-center gap-0.5 px-1.5 py-px rounded-full text-[9.5px] font-semibold bg-violet-100 text-violet-700"
          title={file.transcript_source === 'marked' ? 'Marked as a transcript by you' : 'Detected as a transcript'}
        >
          <Mic className="w-2.5 h-2.5" /> Transcript
        </span>
      )}
      <span
        className={`inline-flex items-center gap-0.5 px-1.5 py-px rounded-full text-[9.5px] font-semibold ${inSummary ? 'bg-emerald-100 text-emerald-700' : unsupported ? 'bg-apple-gray-100 text-apple-gray-400 line-through decoration-apple-gray-300' : 'bg-apple-gray-100 text-apple-gray-500'}`}
        title={file.ai_context?.reason ?? ''}
      >
        <Sparkles className="w-2.5 h-2.5" /> {inSummary ? 'In AI summary' : unsupported ? 'Not for AI summary' : 'Not in AI summary'}
      </span>
    </span>
  );
}

/**
 * Compact version of the summary badge for thumbnails and chips: a sparkle that is green
 * when the file feeds the AI summary, grey when it does not and crossed out for file types
 * the summary never reads (pictures, csv, xlsx...). The reason is in the tooltip.
 */
export function AttachmentAiDot({ file, className = '' }: { file: NoteImage; className?: string }) {
  const featureEnabled = useFeatureFlags();
  if (!featureEnabled('transcript_context') || !file.ai_context) return null;
  const inSummary = !!file.ai_context?.in_summary;
  const unsupported = file.ai_context?.supported === false;
  const label = inSummary ? 'In AI summary' : unsupported ? 'Not for AI summary' : 'Not in AI summary';
  return (
    <span
      className={`relative inline-flex items-center justify-center w-[15px] h-[15px] rounded-full flex-shrink-0 ${inSummary ? 'bg-emerald-100 text-emerald-700' : 'bg-apple-gray-100 text-apple-gray-400'} ${className}`}
      title={file.ai_context?.reason ? `${label} — ${file.ai_context.reason}` : label}
    >
      <Sparkles className="w-2.5 h-2.5" />
      {unsupported && <span className="absolute left-[2px] right-[2px] top-1/2 h-px -rotate-45 bg-current" />}
    </span>
  );
}

export function TranscriptToggle({
  file,
  busy,
  onChange,
  className = '',
}: {
  file: NoteImage;
  busy?: boolean;
  onChange: (transcript: boolean) => void;
  className?: string;
}) {
  const featureEnabled = useFeatureFlags();
  if (!featureEnabled('transcript_context') || file.kind !== 'file') return null;
  return (
    <label
      title="Treat this file as a meeting transcript: its text is read for the AI summary even if it is not vectorized"
      className={`inline-flex items-center gap-1.5 text-[10.5px] text-apple-gray-600 cursor-pointer select-none ${className}`}
    >
      <input
        type="checkbox"
        checked={!!file.is_transcript}
        disabled={busy}
        onChange={e => onChange(e.target.checked)}
        className="rounded border-apple-gray-300 disabled:opacity-50"
      />
      Transcript
    </label>
  );
}

const STATUS_STYLE: Record<ContextAttachment['status'], string> = {
  included: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  truncated: 'bg-amber-50 text-amber-700 border-amber-200',
  failed: 'bg-red-50 text-red-700 border-red-200',
  unreadable: 'bg-red-50 text-red-700 border-red-200',
  skipped: 'bg-apple-gray-50 text-apple-gray-600 border-apple-gray-200',
};
const STATUS_LABEL: Record<ContextAttachment['status'], string> = {
  included: 'used',
  truncated: 'partly read',
  failed: 'failed',
  unreadable: 'unreadable',
  skipped: 'skipped',
};

/** What the last AI summary actually read from attachments. */
export function SummaryContext({ items, blurred = false }: { items?: ContextAttachment[]; blurred?: boolean }) {
  if (!items || items.length === 0) return null;
  return (
    <div className={`mt-2 flex flex-wrap items-center gap-1.5 text-[10.5px]${blurred ? ' blur-sm select-none' : ''}`}>
      <span className="font-semibold opacity-70">From attachments:</span>
      {items.map(item => (
        <span
          key={item.id}
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border ${STATUS_STYLE[item.status]}`}
          title={item.detail ?? STATUS_LABEL[item.status]}
        >
          {item.is_transcript && <Mic className="w-2.5 h-2.5" />}
          <span className="max-w-[160px] truncate">{item.name}</span>
          <span className="opacity-70">· {STATUS_LABEL[item.status]}</span>
        </span>
      ))}
    </div>
  );
}
