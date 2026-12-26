import { Check, ChevronDown, RefreshCw, Save, Sparkles, Trash2, X } from 'lucide-react';

/** Collapsible, editable prompt card (name, text, save, optional AI check and delete). */
interface PromptCardProps {
  label: string;
  description: string;
  value: string;
  rows: number;
  isOpen: boolean;
  isSaving: boolean;
  isSaved: boolean;
  isCritiquing: boolean;
  critique?: string;
  onToggle: () => void;
  onChange: (value: string) => void;
  onSave: () => void;
  /** Omit to hide the "Deep check / Improve" button. */
  onCritique?: () => void;
  onDismissCritique: () => void;
  /** Custom prompts only: editable name + delete. */
  onNameChange?: (name: string) => void;
  namePlaceholder?: string;
  onDelete?: () => void;
}

export function PromptCard({
  label, description, value, rows, isOpen, isSaving, isSaved, isCritiquing, critique,
  onToggle, onChange, onSave, onCritique, onDismissCritique, onNameChange,
  namePlaceholder = 'Name shown in the rewrite dropdown', onDelete,
}: PromptCardProps) {
  return (
    <div className="bz-pcard rounded-xl border border-apple-gray-200 overflow-hidden">
      {/* Collapsible header */}
      <button
        onClick={onToggle}
        className="w-full flex items-center gap-2.5 px-4 py-3 text-left hover:bg-apple-gray-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-apple-blue-500"
        aria-expanded={isOpen}
      >
        <ChevronDown className={`w-4 h-4 text-apple-gray-400 flex-shrink-0 transition-transform ${isOpen ? '' : '-rotate-90'}`} />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-medium text-apple-gray-900 [overflow-wrap:anywhere]">{label || 'Untitled prompt'}</span>
          {!isOpen && <span className="block text-xs text-apple-gray-500 truncate">{description}</span>}
        </span>
        {isSaved && <span className="flex items-center gap-1 text-[11px] text-success flex-shrink-0"><Check className="w-3 h-3" /> Saved</span>}
        <span className="text-[11px] text-apple-gray-400 tabular-nums flex-shrink-0">{(value || '').length} chars</span>
      </button>

      {/* Body */}
      {isOpen && (
        <div className="px-4 pb-4 pt-0 space-y-3 border-t border-apple-gray-100 bg-apple-gray-50/40">
          <p className="text-xs text-apple-gray-500 pt-3">{description}</p>
          {onNameChange && (
            <input
              type="text"
              value={label}
              onChange={(e) => onNameChange(e.target.value)}
              placeholder={namePlaceholder}
              data-suggest={namePlaceholder.includes('e.g.') || undefined}
              className="w-full px-3 py-2 text-sm bg-surface border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
            />
          )}
          <textarea
            value={value}
            onChange={(e) => onChange(e.target.value)}
            spellCheck={false}
            className="w-full px-3 py-2 text-[13px] leading-relaxed bg-surface border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 font-mono"
            rows={rows}
          />
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={onSave}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-black text-white rounded-lg hover:bg-gray-800 disabled:opacity-50 transition-colors"
            >
              {isSaving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : isSaved ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
              {isSaved ? 'Saved' : 'Save'}
            </button>
            {onCritique && (
              <button
                onClick={onCritique}
                disabled={isCritiquing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-apple-blue-600 bg-apple-blue-50 border border-apple-blue-200 rounded-lg hover:bg-apple-blue-100 disabled:opacity-50 transition-colors"
              >
                {isCritiquing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                {isCritiquing ? 'Checking…' : 'Deep check / Improve'}
              </button>
            )}
            {onDelete && (
              <button
                onClick={onDelete}
                className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-error bg-surface border border-apple-gray-300 rounded-lg hover:bg-error-light transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
            )}
          </div>
          {critique && (
            <div className="rounded-lg border border-apple-blue-200 bg-apple-blue-50 p-3">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-apple-blue-700"><Sparkles className="w-3.5 h-3.5" /> Suggestions</span>
                <button onClick={onDismissCritique} title="Dismiss" className="p-0.5 text-apple-blue-400 hover:text-apple-blue-700 rounded">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <pre className="whitespace-pre-wrap break-words text-xs text-apple-gray-700 font-sans">{critique}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
