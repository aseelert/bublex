/**
 * The "review before saving" card: what the assistant wants to write, in words (names instead of ids),
 * plus the customer contacts found in the text. Nothing is saved until the user clicks Confirm.
 */
import { Check, Hand } from 'lucide-react';
import type { AgentPending, CustomerCandidate } from '../../services/api/agent.api';
import { CopyButton, Markdown } from './AgentParts';
import { argDisplay, humanKey, orderedArgs, toolLabel } from '../../utils/agent/agentFormat';

const LONG = new Set(['content', 'description']);

function Value({ k, value, names }: { k: string; value: unknown; names: Record<string, string> }) {
  if (Array.isArray(value)) {
    return (
      <span className="flex flex-wrap gap-1">
        {value.map((v, i) => <span key={i} className="rounded-md bg-orange-50 px-1.5 py-0.5 text-[12px] text-orange-700">{argDisplay(k, v, names)}</span>)}
      </span>
    );
  }
  const text = argDisplay(k, value, names);
  if (LONG.has(k) || text.length > 120) {
    // Formatted like it will look in the note (headings, lists, tables); the copy button gives the markdown source
    return (
      <div className="group relative max-h-60 overflow-y-auto break-words rounded-lg border border-apple-gray-200 bg-apple-gray-50/70 px-2.5 py-1.5 text-[12px] leading-relaxed text-apple-gray-700">
        <CopyButton text={text} label="Copy text" />
        <Markdown text={text} />
      </div>
    );
  }
  return <span className="break-words text-apple-gray-900">{text}</span>;
}

interface Props {
  pending: AgentPending[];
  names: Record<string, string>;
  candidates: CustomerCandidate[];
  ticked: Record<string, boolean>;
  onTick: (email: string, value: boolean) => void;
  onDecide: (approved: boolean) => void;
}

export default function AgentConfirm({ pending, names, candidates, ticked, onTick, onDecide }: Props) {
  return (
    <section className="bx-conf" aria-label="Review before saving">
      <header className="bx-conf-h"><Hand className="h-3.5 w-3.5" aria-hidden="true" />Nothing is saved until you confirm<span>{pending.length} {pending.length === 1 ? 'change' : 'changes'}</span></header>
      <div className="bx-conf-b">
        {pending.map((p) => (
          <div key={p.id} className="bx-conf-item">
            <b>{toolLabel(p.tool)}</b>
            <dl>
              {orderedArgs(p.arguments).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt>{humanKey(k)}</dt>
                  <dd><Value k={k} value={v} names={names} /></dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
        {candidates.length > 0 && (
          <div className="bx-cands rounded-xl border border-apple-gray-200 bg-apple-gray-50/60 p-3">
            <div className="text-[12px] font-semibold text-apple-gray-900">Customer contacts found in the text</div>
            <p className="mb-2 text-[11px] text-apple-gray-500">Not a colleague. Tick the ones to add and link to the account and this item.</p>
            <ul className="space-y-1.5">
              {candidates.map((c) => (
                <li key={c.email}>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-1.5 py-1 hover:bg-surface">
                    <input type="checkbox" className="mt-1 h-3.5 w-3.5 accent-[var(--color-primary)]" checked={!!ticked[c.email]} onChange={(e) => onTick(c.email, e.target.checked)} />
                    <span className="min-w-0 text-[12px]">
                      <span className="font-medium text-apple-gray-900">{c.name}</span>
                      <span className="ml-1.5 text-apple-gray-500">{c.email}</span>
                      <span className={`mt-0.5 block text-[11px] ${c.customer_id ? 'text-apple-gray-500' : 'text-emerald-700'}`}>{c.customer_id ? 'Already a customer contact, will be linked' : 'New customer contact'}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="bx-conf-f">
        <button onClick={() => onDecide(false)} className="bx-btn soft">Cancel</button>
        <button onClick={() => onDecide(true)} className="bx-btn pri"><Check className="h-3.5 w-3.5" />Confirm</button>
      </div>
    </section>
  );
}
