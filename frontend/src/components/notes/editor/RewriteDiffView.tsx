import { useMemo } from 'react';
import { diffLines, summarizeDiff } from '../../../utils/editor/textDiff';
import type { DiffRow, DiffSegment } from '../../../utils/editor/textDiff';

interface RewriteDiffViewProps {
  before: string;
  after: string;
}

const ROW_STYLES: Record<DiffRow['kind'], string> = {
  same: 'text-apple-gray-700',
  removed: 'bg-red-50 text-red-900',
  added: 'bg-green-50 text-green-900',
};
const MARKERS: Record<DiffRow['kind'], string> = { same: ' ', removed: '-', added: '+' };

function Segments({ segments, kind }: { segments: DiffSegment[]; kind: 'removed' | 'added' }) {
  return (
    <>
      {segments.map((segment, index) =>
        segment.kind === kind ? (
          <mark key={index} className={kind === 'removed' ? 'bg-red-200 text-red-950 rounded-sm' : 'bg-green-200 text-green-950 rounded-sm'}>
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  );
}

/** Unified before/after view of an AI rewrite: red = removed, green = added, changed words highlighted. */
export function RewriteDiffView({ before, after }: RewriteDiffViewProps) {
  const rows = useMemo(() => diffLines(before, after), [before, after]);
  const summary = useMemo(() => summarizeDiff(rows), [rows]);

  if (!summary.changed) {
    return (
      <div className="input min-h-[120px] text-sm text-apple-gray-600" role="status">
        The rewrite does not change the text.
      </div>
    );
  }

  return (
    <div className="input min-h-[400px] max-h-[60vh] overflow-y-auto p-0 font-mono text-xs" aria-label="Changes made by the AI rewrite">
      {rows.map((row, index) => (
        <div key={index} className={`flex gap-2 px-2 py-0.5 whitespace-pre-wrap break-words ${ROW_STYLES[row.kind]}`}>
          <span className="select-none w-3 shrink-0 text-apple-gray-400" aria-hidden="true">{MARKERS[row.kind]}</span>
          <span className="min-w-0 flex-1">
            {row.segments && row.kind !== 'same' ? <Segments segments={row.segments} kind={row.kind} /> : row.text || ' '}
          </span>
        </div>
      ))}
    </div>
  );
}

export default RewriteDiffView;
