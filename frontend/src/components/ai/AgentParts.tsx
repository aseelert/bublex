/**
 * Building blocks of the assistant chat: a formatted view of tool JSON, a markdown renderer with real
 * element styles (the app has no typography plugin), and the one-line tool step.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, ChevronRight, Copy } from 'lucide-react';
import MdLink from '../common/MdLink';
import type { AgentStep } from '../../services/api/agent.api';
import { argsSummary, extractSources, jqLines, parseResult, resultHeadline } from '../../utils/agent/agentFormat';
import type { SourceLink } from '../../utils/agent/agentFormat';

const TOKEN: Record<string, string> = {
  key: 'text-sky-700',
  string: 'text-emerald-700',
  number: 'text-orange-600',
  boolean: 'text-purple-700',
  null: 'text-apple-gray-400',
  punct: 'text-apple-gray-500',
};

/** A tool result as indented, coloured JSON like `jq .`; text that is not JSON is shown as it is. */
export function JsonView({ text }: { text: string | undefined }) {
  const value = parseResult(text);
  if (value === null) {
    return <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-apple-gray-700">{text || '(no result recorded)'}</pre>;
  }
  return (
    <pre className="font-mono text-[11px] leading-[1.45]">
      {jqLines(value).map((line, i) => (
        <div key={i} className="whitespace-pre-wrap break-words pl-0" style={{ textIndent: 0 }}>
          {line.map((t, j) => <span key={j} className={TOKEN[t.kind]}>{t.text}</span>)}
        </div>
      ))}
    </pre>
  );
}

/** Copy button that shows on hover of its (relative, `group`) parent; the text is copied as given. */
export function CopyButton({ text, className = '', label = 'Copy' }: { text: string; className?: string; label?: string }) {
  const [done, setDone] = useState(false);
  const copy = (e: React.MouseEvent) => {
    e.stopPropagation();
    void navigator.clipboard?.writeText(text).then(() => { setDone(true); window.setTimeout(() => setDone(false), 1500); });
  };
  return (
    <button type="button" onClick={copy} title={done ? 'Copied' : label} aria-label={label}
      className={`absolute right-1 top-1 z-10 flex h-6 w-6 items-center justify-center rounded-md border border-apple-gray-200 bg-surface text-apple-gray-500 opacity-0 shadow-sm transition-opacity hover:text-apple-gray-900 focus:opacity-100 group-hover:opacity-100 ${className}`}>
      {done ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
    </button>
  );
}

/** Arguments and results as a small formatted block with a label; `copyText` adds a hover copy button. */
export function Block({ label, children, copyText }: { label: string; children: React.ReactNode; copyText?: string }) {
  return (
    <div>
      <div className="mb-0.5 text-[10px] font-medium uppercase tracking-wider text-apple-gray-400">{label}</div>
      <div className="group relative max-h-72 overflow-auto rounded-md border border-apple-gray-200 bg-surface p-2">
        {copyText ? <CopyButton text={copyText} label={`Copy ${label.toLowerCase()}`} /> : null}
        {children}
      </div>
    </div>
  );
}

/** One line per tool call; click to open the arguments and the formatted result. */
export function StepRow({ step }: { step: AgentStep }) {
  const [open, setOpen] = useState(false);
  const state = step.running ? 'running' : step.declined ? 'cancelled' : step.ok ? '' : 'failed';
  const headline = step.declined || step.running ? '' : resultHeadline(step.result);
  const dot = step.running ? 'animate-pulse bg-orange-500' : step.declined ? 'bg-apple-gray-400' : step.ok ? 'bg-emerald-500' : 'bg-red-500';
  return (
    <li>
      <button className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11px] transition-colors hover:bg-apple-gray-100" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
        <span className="shrink-0 font-mono font-semibold text-apple-gray-900">{step.tool}</span>
        <span className="min-w-0 flex-1 truncate text-apple-gray-500">{argsSummary(step.arguments)}</span>
        {headline && <span className="shrink-0 rounded bg-emerald-50 px-1.5 text-emerald-700">{headline}</span>}
        {state && <span className={`shrink-0 ${state === 'failed' ? 'text-red-600' : 'text-apple-gray-500'}`}>{state}</span>}
        <ChevronRight className={`h-3 w-3 shrink-0 text-apple-gray-400 transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && (
        <div className="ml-4 mt-1 mb-1.5 space-y-1.5">
          <Block label="Arguments" copyText={JSON.stringify(step.arguments, null, 2)}><JsonView text={JSON.stringify(step.arguments)} /></Block>
          <Block label="Result" copyText={step.running || step.declined ? undefined : (step.result ?? '')}>
            {step.running ? <span className="text-[11px] text-apple-gray-500">Running…</span> : step.declined ? <span className="text-[11px] text-apple-gray-500">Cancelled before running.</span> : <JsonView text={step.result} />}
          </Block>
        </div>
      )}
    </li>
  );
}

export function StepGroup({ steps, live = false }: { steps: AgentStep[]; live?: boolean }) {
  return (
    <div className="bx-steps ml-1 border-l-2 border-apple-gray-200 pl-3">
      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-apple-gray-400">{live ? 'Tool activity' : `Used ${steps.length} ${steps.length === 1 ? 'tool' : 'tools'}`}</div>
      <ul className="-ml-1 space-y-px">{steps.map((s, i) => <StepRow key={i} step={s} />)}</ul>
    </div>
  );
}

/** Answer text with styled headings, lists, tables, code and links. */
export function Markdown({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        h1: (p) => <h3 className="mb-1 mt-3 text-[15px] font-semibold text-apple-gray-900 first:mt-0" {...p} />,
        h2: (p) => <h3 className="mb-1 mt-3 text-sm font-semibold text-apple-gray-900 first:mt-0" {...p} />,
        h3: (p) => <h4 className="mb-1 mt-2.5 text-sm font-semibold text-apple-gray-900 first:mt-0" {...p} />,
        h4: (p) => <h4 className="mb-1 mt-2 text-xs font-semibold uppercase tracking-wide text-apple-gray-600 first:mt-0" {...p} />,
        p: (p) => <p className="my-1.5 first:mt-0 last:mb-0" {...p} />,
        ul: (p) => <ul className="my-1.5 list-disc space-y-0.5 pl-5 marker:text-apple-gray-400" {...p} />,
        ol: (p) => <ol className="my-1.5 list-decimal space-y-0.5 pl-5 marker:text-apple-gray-400" {...p} />,
        li: (p) => <li className="pl-0.5" {...p} />,
        strong: (p) => <strong className="font-semibold text-apple-gray-900" {...p} />,
        a: ({ href, children }) => <MdLink href={href} className="text-orange-600 underline decoration-orange-300 underline-offset-2 hover:text-orange-700">{children}</MdLink>,
        hr: () => <hr className="my-2 border-apple-gray-200" />,
        blockquote: (p) => <blockquote className="my-2 border-l-2 border-orange-300 pl-3 text-apple-gray-600" {...p} />,
        code: ({ className, children, ...rest }) => (className
          ? <code className={`${className} font-mono text-[12px]`} {...rest}>{children}</code>
          : <code className="rounded bg-apple-gray-100 px-1 py-px font-mono text-[12px] text-apple-gray-800" {...rest}>{children}</code>),
        pre: (p) => <pre className="my-2 overflow-x-auto rounded-lg border border-apple-gray-200 bg-apple-gray-50 p-2.5" {...p} />,
        table: (p) => <div className="my-2 overflow-x-auto rounded-lg border border-apple-gray-200"><table className="w-full border-collapse text-xs" {...p} /></div>,
        thead: (p) => <thead className="bg-apple-gray-50" {...p} />,
        th: (p) => <th className="border-b border-apple-gray-200 px-2 py-1 text-left font-semibold text-apple-gray-700" {...p} />,
        td: (p) => <td className="border-t border-apple-gray-100 px-2 py-1 align-top" {...p} />,
      }}
    >
      {text}
    </ReactMarkdown>
  );
}

const KIND_LABEL: Record<SourceLink['kind'], string> = { note: 'Note', activity: 'Activity', account: 'Account', opportunity: 'Opportunity' };

/** Links to the notes, activities, accounts and opportunities the tools returned (client-side navigation). */
export function Sources({ steps }: { steps: AgentStep[] }) {
  const navigate = useNavigate();
  const links = extractSources(steps.filter((s) => s.ok && !s.write).map((s) => parseResult(s.result)).filter((v) => v !== null));
  if (links.length === 0) return null;
  return (
    <div className="bx-sources mt-3 border-t border-apple-gray-100 pt-2.5">
      <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-apple-gray-400">Sources</div>
      <div className="flex flex-wrap gap-1.5">
        {links.map((l) => (
          <a key={l.key} href={l.href} onClick={(e) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); navigate(l.href); } }}
            className="bx-chip inline-flex max-w-full items-center gap-1.5 rounded-full border border-apple-gray-200 bg-surface px-2.5 py-1 text-[11px] text-apple-gray-700 shadow-sm transition-colors hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700" title={l.href}>
            <span className="shrink-0 rounded bg-apple-gray-100 px-1 text-[9px] font-semibold uppercase tracking-wide text-apple-gray-500">{KIND_LABEL[l.kind]}</span>
            <span className="truncate">{l.label}</span>
          </a>
        ))}
      </div>
    </div>
  );
}
