/**
 * Settings → AI → Prompts: the system prompts and the custom prompt library, grouped by AI feature.
 * Each feature is a fold (closed at first, remembered for the browser session); a search opens every group with a
 * match. Inside a group each prompt folds on its own. The state (texts, saved values, library) comes from
 * useAiPrompts in AISettingsSection, so unsaved edits survive switching tabs.
 */
import { useMemo, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, RefreshCw, RotateCcw, Save, Search, Sparkles, X } from 'lucide-react';
import SmartTextarea from '../../common/SmartTextarea';
import { PromptLibraryPanel } from './PromptLibraryPanel';
import { PROMPTS, filterPrompts, groupPrompts, type PromptField, type PromptMeta } from '../../../utils/settings/aiPrompts';
import type { AiPromptsState } from './useAiPrompts';

const OPEN_GROUPS_KEY = 'bx-ai-prompt-groups';

function readOpenGroups(): Set<string> {
  try {
    const raw = sessionStorage.getItem(OPEN_GROUPS_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeOpenGroups(groups: Set<string>) {
  try { sessionStorage.setItem(OPEN_GROUPS_KEY, JSON.stringify([...groups])); } catch { /* private mode: not remembered */ }
}

const toggled = <T,>(set: Set<T>, value: T) => {
  const next = new Set(set);
  if (next.has(value)) next.delete(value); else next.add(value);
  return next;
};

export function AiPromptsTab({ state, promptManagement, onOpenAdmin }: { state: AiPromptsState; promptManagement: boolean; onOpenAdmin?: () => void }) {
  const { prompts, savedPrompts, systemInfo, apps, customPrompts, assignments, isOverwritten, overwrittenCount } = state;
  const [query, setQuery] = useState('');
  const [onlyOverwritten, setOnlyOverwritten] = useState(false);
  const [openGroups, setOpenGroupsState] = useState<Set<string>>(readOpenGroups);
  const [open, setOpen] = useState<Set<PromptField>>(new Set());
  const [showDefault, setShowDefault] = useState<Set<PromptField>>(new Set());
  const setOpenGroups = (next: Set<string>) => { setOpenGroupsState(next); writeOpenGroups(next); };

  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () => filterPrompts(prompts, query, onlyOverwritten, isOverwritten),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [prompts, query, onlyOverwritten, systemInfo, savedPrompts],
  );
  const grouped = useMemo(() => groupPrompts(filtered), [filtered]);
  const allGroups = useMemo(() => groupPrompts(PROMPTS).map((g) => g.group), []);
  const filtering = !!q || onlyOverwritten;

  const appsOf = (items: PromptMeta[]) =>
    Array.from(new Set(items.map((m) => state.applicationOf(m.field)).filter((a): a is string => !!a)));

  return (
    <div className="space-y-4">
      <div className="bz-card bz-ai-prompts-head">
        <div className="bz-card-h">
          <h3 id="sc-prompt-library">Prompt library</h3>
          <span className="bz-cnt" title="System prompts">{PROMPTS.length} system</span>
          {customPrompts.length > 0 && <span className="bz-cnt" title="Custom prompts">{customPrompts.length} custom</span>}
          {overwrittenCount > 0 && <span className="bz-chip bz-chip-butter" title="System prompts you changed">{overwrittenCount} overwritten</span>}
        </div>
        <p className="bz-sub">
          <b>System prompts</b> ship with Bublex and stay editable; a changed one is marked <em>Overwritten</em> and can be restored at any time.{' '}
          <b>Custom prompts</b> are your own per feature, with German / English variants; pick which prompt each AI feature uses in its group.
        </p>

        {!promptManagement && (
          <div role="status" className="bz-note bz-note-warn">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <div>
              <b>Prompt management is switched off.</b>
              <small>System prompts stay editable here, but custom prompts, per-feature assignment and the prompt selector in the AI feature boxes are unavailable.</small>
            </div>
            {onOpenAdmin && (
              <button type="button" onClick={onOpenAdmin} className="bz-pill">Open Admin → Features</button>
            )}
          </div>
        )}

        <div className="bz-toolbar">
          <div className="bz-search">
            <Search className="w-4 h-4" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search prompts by name or content…"
              aria-label="Search prompts"
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} title="Clear" aria-label="Clear search"><X className="w-3.5 h-3.5" /></button>
            )}
          </div>
          <button type="button" className="bz-pill" disabled={!prompts}
            onClick={() => { setOpenGroups(new Set(allGroups)); setOpen(new Set(filtered.map((m) => m.field))); }}>
            Expand all
          </button>
          <button type="button" className="bz-pill" disabled={!prompts}
            onClick={() => { setOpenGroups(new Set()); setOpen(new Set()); }}>
            Collapse all
          </button>
          <button type="button" className={`bz-pill ${onlyOverwritten ? 'bz-pill-on' : ''}`} aria-pressed={onlyOverwritten}
            onClick={() => setOnlyOverwritten((v) => !v)}>
            Overwritten only{overwrittenCount > 0 ? ` (${overwrittenCount})` : ''}
          </button>
          <button type="button" className="bz-pill" onClick={state.resetAll} disabled={state.resettingAll || !prompts}>
            {state.resettingAll ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
            Reset all
          </button>
        </div>

        {state.error && (
          <div role="alert" className="mt-2 flex items-center gap-2 text-sm text-error bg-error-light border border-error rounded-lg px-3 py-2">
            <X className="w-4 h-4 flex-shrink-0" /> {state.error}
          </div>
        )}
      </div>

      {!prompts ? (
        <div className="flex items-center gap-2 text-sm text-apple-gray-500 py-8 justify-center">
          <RefreshCw className="w-4 h-4 animate-spin" /> Loading prompts…
        </div>
      ) : filtered.length === 0 ? (
        <div className="bz-empty">{q ? `No prompts match “${query}”.` : 'No overwritten prompts.'}</div>
      ) : (
        <div className="bz-pgroups" data-testid="prompt-groups">
          {grouped.map(({ group, items }) => {
            const groupOpen = filtering || openGroups.has(group);
            const edited = items.filter((m) => isOverwritten(m.field)).length;
            const groupApps = promptManagement ? appsOf(items) : [];
            const custom = customPrompts.filter((c) => groupApps.includes(c.application)).length;
            const bodyId = `prompt-group-${group.replace(/\W+/g, '-').toLowerCase()}`;
            return (
              <section key={group} className={`bz-card bz-pgroup ${groupOpen ? 'is-open' : ''}`}>
                <button
                  type="button"
                  className="bz-pgroup-h"
                  aria-expanded={groupOpen}
                  aria-controls={bodyId}
                  disabled={filtering}
                  title={filtering ? 'Clear the search to fold groups' : undefined}
                  onClick={() => setOpenGroups(toggled(openGroups, group))}
                >
                  <ChevronDown className="bz-pgroup-chev w-4 h-4" aria-hidden="true" />
                  <span className="bz-pgroup-t">{group}</span>
                  <span className="bz-cnt">{items.length} {items.length === 1 ? 'prompt' : 'prompts'}</span>
                  {custom > 0 && <span className="bz-cnt">{custom} custom</span>}
                  {edited > 0 && <span className="bz-chip bz-chip-butter">{edited} overwritten</span>}
                </button>
                {groupOpen && (
                  <div id={bodyId} className="bz-pgroup-b space-y-2">
                    {items.map((meta) => (
                      <PromptCard
                        key={meta.field}
                        meta={meta}
                        state={state}
                        isOpen={open.has(meta.field) || !!q}
                        onToggle={() => setOpen((prev) => toggled(prev, meta.field))}
                        showDefault={showDefault.has(meta.field)}
                        onToggleDefault={() => setShowDefault((prev) => toggled(prev, meta.field))}
                      />
                    ))}
                    {groupApps.map((appKey) => {
                      const app = apps.find((a) => a.key === appKey);
                      return app ? (
                        <PromptLibraryPanel
                          key={appKey}
                          app={app}
                          prompts={customPrompts.filter((p) => p.application === appKey)}
                          assignment={assignments.find((a) => a.application === appKey)}
                          onChanged={state.reloadLibrary}
                          onError={state.setError}
                        />
                      ) : null;
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PromptCard({ meta, state, isOpen, onToggle, showDefault, onToggleDefault }: {
  meta: PromptMeta;
  state: AiPromptsState;
  isOpen: boolean;
  onToggle: () => void;
  showDefault: boolean;
  onToggleDefault: () => void;
}) {
  const { prompts, savedPrompts, systemInfo } = state;
  const value = prompts?.[meta.field] ?? '';
  const isSaving = state.savingField === meta.field;
  const isSaved = state.savedField === meta.field;
  const isCritiquing = state.critiquingField === meta.field;
  const critique = state.critiques[meta.field];
  const overwritten = state.isOverwritten(meta.field);
  return (
    <div id={`prompt-${meta.field}`} className="bz-pcard rounded-xl border border-apple-gray-200 overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        className="w-full flex items-center gap-2.5 px-4 py-3 text-left hover:bg-apple-gray-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-apple-blue-500"
        aria-expanded={isOpen}
      >
        <ChevronDown className={`w-4 h-4 text-apple-gray-400 flex-shrink-0 transition-transform ${isOpen ? '' : '-rotate-90'}`} />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-medium text-apple-gray-900 [overflow-wrap:anywhere]">{meta.label}</span>
          {!isOpen && <span className="block text-xs text-apple-gray-500 truncate">{meta.description}</span>}
        </span>
        {isSaved && <span className="flex items-center gap-1 text-[11px] text-success flex-shrink-0"><Check className="w-3 h-3" /> Saved</span>}
        {value !== (savedPrompts[meta.field] ?? value) && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-apple-gray-100 text-apple-gray-600 flex-shrink-0">Unsaved</span>}
        {overwritten
          ? <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-warning-light text-warning-dark flex-shrink-0" title="You changed this system prompt from its shipped default">Overwritten</span>
          : <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-apple-gray-100 text-apple-gray-500 flex-shrink-0" title="Shipped default">System default</span>}
        <span className="text-[11px] text-apple-gray-400 tabular-nums flex-shrink-0">{value.length} chars</span>
      </button>

      {isOpen && (
        <div className="px-4 pb-4 pt-0 space-y-3 border-t border-apple-gray-100 bg-apple-gray-50/40">
          <p className="text-xs text-apple-gray-500 pt-3">{meta.description}</p>
          <SmartTextarea autoGrow={false}
            value={value}
            onChange={(e) => state.setValue(meta.field, e.target.value)}
            spellCheck={false}
            aria-label={meta.label}
            className="w-full px-3 py-2 text-[13px] leading-relaxed bg-surface border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 font-mono"
            rows={meta.rows}
          />
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => state.save(meta.field)}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-primary text-white rounded-lg hover:bg-primary-hover disabled:opacity-50 transition-colors"
            >
              {isSaving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : isSaved ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
              {isSaved ? 'Saved' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => state.critique(meta.field)}
              disabled={isCritiquing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-apple-blue-600 bg-apple-blue-50 border border-apple-blue-200 rounded-lg hover:bg-apple-blue-100 disabled:opacity-50 transition-colors"
            >
              {isCritiquing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              {isCritiquing ? 'Checking…' : 'Deep check / Improve'}
            </button>
            {overwritten && (
              <>
                <button
                  type="button"
                  onClick={() => state.restoreDefault(meta.field)}
                  disabled={state.restoringField === meta.field}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-apple-gray-700 bg-surface border border-apple-gray-300 rounded-lg hover:bg-apple-gray-100 disabled:opacity-50 transition-colors"
                >
                  {state.restoringField === meta.field ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                  Restore default
                </button>
                <button type="button" onClick={onToggleDefault} className="px-3 py-1.5 text-xs font-medium text-apple-gray-600 hover:underline">
                  {showDefault ? 'Hide default' : 'Compare with default'}
                </button>
              </>
            )}
          </div>
          {overwritten && showDefault && systemInfo[meta.field] && (
            <div className="rounded-lg border border-apple-gray-200 bg-apple-gray-50 p-3">
              <div className="text-[11px] font-semibold text-apple-gray-500 mb-1">Shipped default</div>
              <pre className="whitespace-pre-wrap break-words text-xs text-apple-gray-600 font-mono">{systemInfo[meta.field].default_body}</pre>
            </div>
          )}
          {critique && (
            <div className="rounded-lg border border-apple-blue-200 bg-apple-blue-50 p-3">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-apple-blue-700"><Sparkles className="w-3.5 h-3.5" /> Suggestions</span>
                <button type="button" onClick={() => state.dismissCritique(meta.field)} title="Dismiss" className="p-0.5 text-apple-blue-400 hover:text-apple-blue-700 rounded">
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
