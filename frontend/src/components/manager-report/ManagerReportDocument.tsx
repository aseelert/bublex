/**
 * ManagerReportDocument
 * The latest generated report as a document card (middle column). It shows the
 * assistant answer that the chat marks as the report; same state, no extra API calls.
 */
import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { Copy, Check, Download, FileText } from 'lucide-react';
import AiBubbles from '../common/AiBubbles';
import type { ManagerReportData } from '../../types';

interface Props {
  content: string | null;
  reportData: ManagerReportData | null;
  loading: boolean;
  onExport?: () => void;
}

const day = (iso: string) =>
  new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

export default function ManagerReportDocument({ content, reportData, loading, onExport }: Props) {
  const [copied, setCopied] = useState(false);
  const period = reportData ? `${day(reportData.period.start)} – ${day(reportData.period.end)}` : null;
  const accounts = reportData?.summary.accounts_count;

  const copy = async () => {
    if (!content) return;
    await navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <section className="mr-doc" aria-label="Report">
      <div className="mr-doc-top">
        {period && <span className="mr-doc-tag mr-doc-tag-acc">{period}</span>}
        {accounts !== undefined && <span className="mr-doc-tag">{accounts} account{accounts === 1 ? '' : 's'}</span>}
        <span style={{ flex: 1 }} />
        {content && (
          <button type="button" className="mr-doc-btn" onClick={copy}>
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        )}
        {onExport && reportData && (
          <button type="button" className="mr-doc-btn" onClick={onExport}>
            <Download className="w-3.5 h-3.5" /> Markdown
          </button>
        )}
      </div>
      {content ? (
        <div className="mr-doc-body">
          <ReactMarkdown>{content}</ReactMarkdown>
        </div>
      ) : loading ? (
        <div className="mr-doc-empty">
          <AiBubbles variant="field" label="Building the report…" />
        </div>
      ) : (
        <div className="mr-doc-empty">
          <div className="mr-doc-icon"><FileText className="w-7 h-7" /></div>
          <h2>Your report appears here</h2>
          <p>
            Choose the period, accounts and content on the left, then press Generate report.
            Pick a starting point in the chat on the right and the answer is written here as a document.
          </p>
        </div>
      )}
    </section>
  );
}
