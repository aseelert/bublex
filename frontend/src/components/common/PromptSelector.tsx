import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, MessageSquareText } from 'lucide-react';
import {
  assignPrompt,
  getCustomPrompts,
  getPromptApplications,
  getPromptAssignments,
  promptErrorMessage,
  type CustomPrompt,
} from '../../services/api/prompts.api';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';

interface PromptSelectorProps {
  /** Application area key: summary, rewrite, title, manager_report, … */
  application: string;
  /** `icon` = just the icon (tooltip names the prompt); `label` = icon + prompt name. */
  variant?: 'icon' | 'label';
  className?: string;
}

/**
 * Compact control for AI feature boxes: shows which prompt the feature will use
 * and lets the user pick another configured one. The choice is stored through the
 * same assignment the Settings → Prompts page edits, so both always agree.
 */
export default function PromptSelector({ application, variant = 'label', className = '' }: PromptSelectorProps) {
  const featureEnabled = useFeatureFlags();
  const [open, setOpen] = useState(false);
  const [prompts, setPrompts] = useState<CustomPrompt[]>([]);
  const [assignedName, setAssignedName] = useState<string | null>(null);
  const [overwritten, setOverwritten] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, assignments, apps] = await Promise.all([getCustomPrompts(application), getPromptAssignments(), getPromptApplications()]);
      setOverwritten(!!apps.find(a => a.key === application)?.builtin.some(b => b.customized));
      setPrompts(list);
      const current = assignments.find(a => a.application === application);
      setAssignedName(current?.prompt_name ?? null);
    } catch {
      /* selector stays on "Default" if the prompt API is unavailable */
    }
  }, [application]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    // Settings (or another selector) changed an assignment.
    const on = () => load();
    window.addEventListener('prompt-assignments-changed', on);
    return () => window.removeEventListener('prompt-assignments-changed', on);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - 268)) });
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (!featureEnabled('prompt_management')) return null;

  // One entry per logical prompt (name); variants are chosen by language at run time.
  const logical = prompts.filter((p, i, all) => all.findIndex(q => q.name.toLowerCase() === p.name.toLowerCase()) === i);
  const isCurrent = (p: CustomPrompt) => !!assignedName && p.name.toLowerCase() === assignedName.toLowerCase();
  const systemLabel = overwritten ? 'System (overwritten)' : 'System';
  const currentLabel = assignedName ?? systemLabel;

  const choose = async (promptId: number | null) => {
    try {
      await assignPrompt(application, promptId);
      setError(null);
      setOpen(false);
      window.dispatchEvent(new CustomEvent('prompt-assignments-changed'));
      await load();
    } catch (e) {
      setError(promptErrorMessage(e, 'Could not change the prompt.'));
    }
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={e => { e.stopPropagation(); setOpen(o => !o); }}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={`Prompt: ${currentLabel} — click to change`}
        className={`inline-flex items-center gap-1 rounded-lg text-xs transition-colors ${
          variant === 'icon' ? 'p-2 bg-apple-gray-100 text-apple-gray-600 hover:bg-apple-gray-200' : 'px-2 py-1 bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200 max-w-[150px]'
        } ${className}`}
      >
        <MessageSquareText className="w-3.5 h-3.5 flex-shrink-0" />
        {variant === 'label' && <span className="truncate">{currentLabel}</span>}
        {variant === 'label' && <ChevronDown className="w-3 h-3 flex-shrink-0" />}
        {variant === 'icon' && assignedName && <span className="w-1.5 h-1.5 rounded-full bg-primary" aria-hidden="true" />}
      </button>

      {open && pos && createPortal(
        <>
          <div role="presentation" className="fixed inset-0" style={{ zIndex: 110 }} onClick={() => setOpen(false)} />
          <div
            role="listbox"
            className="fixed w-64 rounded-xl shadow-xl border border-apple-gray-200 p-1.5"
            style={{ zIndex: 111, top: pos.top, left: pos.left, backgroundColor: 'var(--color-bg-primary)' }}
          >
            <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-apple-gray-400">
              Prompt for the next run
            </div>
            {[{ id: null as number | null, name: overwritten ? 'System prompt (overwritten)' : 'System prompt', current: !assignedName }, ...logical.map(p => ({ id: p.id as number | null, name: p.name, current: isCurrent(p) }))].map(option => (
              <button
                key={option.id ?? 'default'}
                role="option"
                aria-selected={option.current}
                onClick={() => choose(option.id)}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-sm transition-colors ${option.current ? 'bg-primary-light' : 'hover:bg-apple-gray-100'}`}
              >
                <span className="flex-1 min-w-0 truncate text-apple-gray-900">{option.name}</span>
                {option.current && <Check className="w-4 h-4 text-primary flex-shrink-0" />}
              </button>
            ))}
            {logical.length === 0 && (
              <div className="px-2.5 py-1.5 text-[11px] text-apple-gray-500">No custom prompts yet — add some in Settings → AI / Ollama → Prompts.</div>
            )}
            {error && <div className="mx-1 mt-1 p-2 rounded text-[11px] bg-error-light text-error-dark">{error}</div>}
          </div>
        </>,
        document.body,
      )}
    </>
  );
}
