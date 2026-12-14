import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, RefreshCw, Check, X, RotateCcw, Save, Download, Trash2, Sparkles,
  ChevronDown, Search, Server, Cpu, MessageSquareText, Wifi, WifiOff, HardDrive, Pencil, Plus,
} from 'lucide-react';
import type { OllamaConnectionStatus, RecommendedModel, AISettings } from '../../../services/api';
import {
  getAISettings,
  updateAISettings,
  resetAIPrompts,
  critiquePrompt,
} from '../../../services/api';
import {
  getCustomPrompts,
  getPromptApplications,
  getPromptAssignments,
  getSystemPrompts,
  type CustomPrompt,
  type PromptApplication,
  type PromptAssignment,
  type SystemPrompt,
} from '../../../services/api/prompts.api';
import { useFeatureFlags } from '../../../hooks/useFeatureFlags';
import { PromptLibraryPanel } from './PromptLibraryPanel';
import { SectionHeader } from './SectionHeader';
import { IndexHealthCard } from './IndexHealthCard';
import { FeatureModelsCard } from './FeatureModelsCard';
import { AgentProvidersCard } from './AgentProvidersCard';
import SmartTextarea from '../../common/SmartTextarea';
import { sameModel } from '../../../utils/models';
import { useLayoutContext } from '../../../contexts/LayoutContext';
import BxSelect from '../../common/BxSelect';

interface AISettingsSectionProps {
  // Connection state
  ollamaUrl: string;
  setOllamaUrl: (url: string) => void;
  ollamaStatus: OllamaConnectionStatus | null;
  testing: boolean;
  onTestConnection: () => Promise<void>;

  // Model selection
  chatModel: string;
  setChatModel: (model: string) => void;
  embeddingModel: string;
  setEmbeddingModel: (model: string) => void;

  // Model management
  recommendedModels: RecommendedModel[];
  downloadingModel: string | null;
  onDownloadModel: (modelName: string) => Promise<void>;
  onDeleteModel: (modelName: string) => Promise<void>;
  isModelInstalled: (modelName: string) => boolean;
  getInstalledModelName: (modelName: string) => string | null;

  // Prompts (kept for backwards compatibility with the parent hook; the
  // editor below loads/saves the full set of prompt fields on its own).
  rewritePromptDe: string;
  setRewritePromptDe: (prompt: string) => void;
  rewritePromptEn: string;
  setRewritePromptEn: (prompt: string) => void;
  summaryPrompt: string;
  setSummaryPrompt: (prompt: string) => void;
  onResetPrompts: () => Promise<void>;

  // Auto-save status
  autoSaveStatus: 'idle' | 'saving' | 'saved';

  /** Jump to Settings → Admin (used by the "prompt management is off" notice). */
  onOpenAdmin?: () => void;
}

// All editable prompt fields, grouped for display.
type PromptField = keyof Pick<
  AISettings,
  | 'rewrite_prompt_de'
  | 'rewrite_prompt_en'
  | 'summary_prompt'
  | 'manager_report_prompt'
  | 'title_prompt_de'
  | 'title_prompt_en'
  | 'rag_chat_prompt'
  | 'action_item_summary_prompt'
  | 'classification_prompt'
  | 'document_summary_prompt'
  | 'manager_report_quick_prompts'
>;

interface PromptMeta {
  field: PromptField;
  label: string;
  description: string;
  group: string;
  rows: number;
}

// Flat list (grouping derived from `group`). Order defines display order.
const PROMPTS: PromptMeta[] = [
  { field: 'rewrite_prompt_de', label: 'Rewrite Prompt (German)', description: 'Used when cleaning up / rewriting note content in German.', group: 'Rewrite', rows: 8 },
  { field: 'rewrite_prompt_en', label: 'Rewrite Prompt (English)', description: 'Used when cleaning up / rewriting note content in English.', group: 'Rewrite', rows: 8 },
  { field: 'summary_prompt', label: 'Summary Prompt', description: 'Template for generating note summaries.', group: 'Summary', rows: 8 },
  { field: 'document_summary_prompt', label: 'Document Summary Prompt', description: 'Per-document digest used when summarizing a note that has document attachments (contracts, transcripts…). Placeholders: {lang_instruction}, {filename}, {content}.', group: 'Summary', rows: 10 },
  { field: 'manager_report_prompt', label: 'Manager Report Prompt', description: 'Template for the account / manager report generation.', group: 'Manager Report', rows: 12 },
  { field: 'manager_report_quick_prompts', label: 'Manager Report Quick Prompts', description: 'Suggested-question buttons shown in the Manager Report chat — one question per line. Use {accounts} for the selected accounts (or all accounts) and {period} for the report dates; no names.', group: 'Manager Report', rows: 5 },
  { field: 'title_prompt_de', label: 'Title Prompt (German)', description: 'Generates a short note title in German.', group: 'Title', rows: 6 },
  { field: 'title_prompt_en', label: 'Title Prompt (English)', description: 'Generates a short note title in English.', group: 'Title', rows: 6 },
  { field: 'rag_chat_prompt', label: 'RAG Chat Prompt', description: 'System prompt for retrieval-augmented chat over notes. Placeholders: {lang_instruction}, {structure}, {context}, {question}.', group: 'RAG Chat', rows: 14 },
  { field: 'action_item_summary_prompt', label: 'Action-item Summary Prompt', description: 'Summarizes open action items into a digest.', group: 'Action-item Summary', rows: 8 },
  { field: 'classification_prompt', label: 'Classification Prompt', description: 'Classifies notes (category / type / sentiment).', group: 'Classification', rows: 8 },
];

const EMPTY_PROMPTS = (s: AISettings): Record<PromptField, string> => ({
  rewrite_prompt_de: s.rewrite_prompt_de,
  rewrite_prompt_en: s.rewrite_prompt_en,
  summary_prompt: s.summary_prompt,
  manager_report_prompt: s.manager_report_prompt,
  title_prompt_de: s.title_prompt_de,
  title_prompt_en: s.title_prompt_en,
  rag_chat_prompt: s.rag_chat_prompt,
  action_item_summary_prompt: s.action_item_summary_prompt,
  classification_prompt: s.classification_prompt,
  document_summary_prompt: s.document_summary_prompt,
  manager_report_quick_prompts: s.manager_report_quick_prompts,
});

type Tab = 'connection' | 'prompts';

/**
 * Model dropdown that never silently shows a different model: a saved model that is not
 * installed stays selected, marked "not installed", with a hint below.
 */
export function ModelSelect({ value, onChange, installed }: { value: string; onChange: (m: string) => void; installed: string[] }) {
  const match = installed.find((m) => sameModel(m, value));
  const missing = !!value && !match;
  return (
    <>
      <BxSelect
        value={match ?? value}
        onChange={(e) => onChange(e.target.value)}
        className={`w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 ${missing ? 'border-amber-400' : 'border-apple-gray-300'}`}
      >
        {missing && <option value={value}>{value} (not installed)</option>}
        {installed.map((model) => (<option key={model} value={model}>{model}</option>))}
      </BxSelect>
      {missing && (
        <p className="mt-1 flex items-center gap-1 text-xs text-amber-700">
          <AlertTriangle className="w-3 h-3" /> {value} is not installed. Pull it below or pick an installed model.
        </p>
      )}
    </>
  );
}

export function AISettingsSection({
  ollamaUrl,
  setOllamaUrl,
  ollamaStatus,
  testing,
  onTestConnection,
  chatModel,
  setChatModel,
  embeddingModel,
  setEmbeddingModel,
  recommendedModels,
  downloadingModel,
  onDownloadModel,
  onDeleteModel,
  isModelInstalled,
  getInstalledModelName,
  autoSaveStatus,
  onOpenAdmin,
}: AISettingsSectionProps) {
  const bubble = useLayoutContext().layout === 'bubble';
  const [tab, setTab] = useState<Tab>('connection');
  const [customModelName, setCustomModelName] = useState('');

  // Local prompt editor state (full set of prompt fields).
  const [prompts, setPrompts] = useState<Record<PromptField, string> | null>(null);
  const [savingField, setSavingField] = useState<PromptField | null>(null);
  const [savedField, setSavedField] = useState<PromptField | null>(null);
  const [resettingAll, setResettingAll] = useState(false);
  const [critiquingField, setCritiquingField] = useState<PromptField | null>(null);
  const [critiques, setCritiques] = useState<Partial<Record<PromptField, string>>>({});
  const [promptError, setPromptError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<PromptField>>(new Set());

  // System prompts vs. what has been overwritten (compared with the shipped defaults),
  // plus the custom prompt library per application group.
  const featureEnabled = useFeatureFlags();
  const [systemInfo, setSystemInfo] = useState<Record<string, SystemPrompt>>({});
  const [savedPrompts, setSavedPrompts] = useState<Record<string, string>>({});
  const [apps, setApps] = useState<PromptApplication[]>([]);
  const [customPrompts, setCustomPrompts] = useState<CustomPrompt[]>([]);
  const [assignments, setAssignments] = useState<PromptAssignment[]>([]);
  const [onlyOverwritten, setOnlyOverwritten] = useState(false);
  const [showDefault, setShowDefault] = useState<Set<PromptField>>(new Set());
  const [restoringField, setRestoringField] = useState<PromptField | null>(null);

  const reloadLibrary = async () => {
    // Independent calls: one failing (e.g. a backend that predates /prompts/system) must not
    // take the custom prompts and assignments down with it.
    const [system, a, custom, assigned] = await Promise.allSettled([
      getSystemPrompts(), getPromptApplications(), getCustomPrompts(), getPromptAssignments(),
    ]);
    if (system.status === 'fulfilled') setSystemInfo(Object.fromEntries(system.value.map((sp) => [sp.field, sp])));
    if (a.status === 'fulfilled') setApps(a.value);
    if (custom.status === 'fulfilled') setCustomPrompts(custom.value);
    if (assigned.status === 'fulfilled') setAssignments(assigned.value);
    const failed = [system, a, custom, assigned].filter((r) => r.status === 'rejected');
    if (failed.length > 0) {
      console.error('Failed to load prompt library', failed);
      setPromptError(
        system.status === 'rejected'
          ? 'Prompt details could not be loaded. The backend is probably running an older version — restart it to enable overwritten markers and defaults.'
          : 'Part of the prompt library could not be loaded.'
      );
    }
  };
  // Which AI application a system prompt belongs to; falls back to the applications list.
  const applicationOf = (field: PromptField): string | undefined =>
    systemInfo[field]?.application ?? apps.find((app) => app.builtin.some((b) => b.field === field))?.key;
  const isOverwritten = (field: PromptField) => {
    const info = systemInfo[field];
    return !!info && (savedPrompts[field] ?? info.body) !== info.default_body;
  };

  // Load the full prompt set on mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const settings = await getAISettings();
        if (!cancelled) {
          setPrompts(EMPTY_PROMPTS(settings));
          setSavedPrompts(EMPTY_PROMPTS(settings));
        }
        if (!cancelled) await reloadLibrary();
      } catch (err) {
        if (!cancelled) setPromptError('Failed to load prompts');
        console.error('Failed to load AI prompts', err);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const handleCustomModelDownload = () => {
    if (customModelName.trim()) {
      onDownloadModel(customModelName.trim());
      setCustomModelName('');
    }
  };

  const setPromptValue = (field: PromptField, value: string) => {
    setPrompts((prev) => (prev ? { ...prev, [field]: value } : prev));
  };

  const toggleOpen = (field: PromptField) =>
    setOpen((prev) => {
      const next = new Set(prev);
      next.has(field) ? next.delete(field) : next.add(field);
      return next;
    });

  const handleSavePrompt = async (field: PromptField) => {
    if (!prompts) return;
    setSavingField(field);
    setPromptError(null);
    try {
      await updateAISettings({ [field]: prompts[field] });
      setSavedPrompts((prev) => ({ ...prev, [field]: prompts[field] }));
      reloadLibrary();
      setSavedField(field);
      setTimeout(() => setSavedField((cur) => (cur === field ? null : cur)), 2000);
    } catch (err) {
      setPromptError('Failed to save prompt');
      console.error('Failed to save prompt', err);
    } finally {
      setSavingField((cur) => (cur === field ? null : cur));
    }
  };

  const handleResetAllPrompts = async () => {
    setResettingAll(true);
    setPromptError(null);
    try {
      const settings = await resetAIPrompts();
      setPrompts(EMPTY_PROMPTS(settings));
      setSavedPrompts(EMPTY_PROMPTS(settings));
      setCritiques({});
      reloadLibrary();
    } catch (err) {
      setPromptError('Failed to reset prompts');
      console.error('Failed to reset prompts', err);
    } finally {
      setResettingAll(false);
    }
  };

  const handleRestoreDefault = async (field: PromptField) => {
    const info = systemInfo[field];
    if (!info) return;
    setRestoringField(field);
    setPromptError(null);
    try {
      await updateAISettings({ [field]: info.default_body });
      setPrompts((prev) => (prev ? { ...prev, [field]: info.default_body } : prev));
      setSavedPrompts((prev) => ({ ...prev, [field]: info.default_body }));
      await reloadLibrary();
    } catch (err) {
      setPromptError('Failed to restore the default prompt');
      console.error('Failed to restore default prompt', err);
    } finally {
      setRestoringField((cur) => (cur === field ? null : cur));
    }
  };

  const handleCritique = async (field: PromptField) => {
    if (!prompts) return;
    setCritiquingField(field);
    setPromptError(null);
    try {
      const { critique } = await critiquePrompt(prompts[field]);
      setCritiques((prev) => ({ ...prev, [field]: critique }));
    } catch (err) {
      setPromptError('Failed to critique prompt');
      console.error('Failed to critique prompt', err);
    } finally {
      setCritiquingField((cur) => (cur === field ? null : cur));
    }
  };

  // Search filter across label / description / content.
  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!prompts) return [];
    return PROMPTS.filter((m) =>
      (!onlyOverwritten || isOverwritten(m.field)) && (
      !q ||
      m.label.toLowerCase().includes(q) ||
      m.description.toLowerCase().includes(q) ||
      m.group.toLowerCase().includes(q) ||
      (prompts[m.field] || '').toLowerCase().includes(q))
    );
  }, [prompts, q, onlyOverwritten, systemInfo, savedPrompts]);

  const overwrittenCount = PROMPTS.filter((m) => isOverwritten(m.field)).length;

  // Group the filtered prompts, preserving order.
  const grouped = useMemo(() => {
    const out: { group: string; items: PromptMeta[] }[] = [];
    for (const m of filtered) {
      const last = out[out.length - 1];
      if (last && last.group === m.group) last.items.push(m);
      else out.push({ group: m.group, items: [m] });
    }
    return out;
  }, [filtered]);

  const connected = !!ollamaStatus?.connected;
  // Ollama can list the same tag twice; show each model once.
  const installedModels = Array.from(new Set(ollamaStatus?.available_models ?? []));
  const modelCount = installedModels.length;

  const promptManagement = featureEnabled('prompt_management');

  // Bubble: the prompt library list on the Models tab. The pencil jumps to the editor of that prompt.
  const LIB_DOTS = ['#7C8BF2', '#F2B13A', '#3DBE7E', '#B39DFF', '#F25C54', '#4FB3D9'];
  const editPrompt = (field?: PromptField) => {
    setTab('prompts');
    if (field) {
      setOpen((prev) => new Set(prev).add(field));
      setTimeout(() => document.getElementById(`prompt-${field}`)?.scrollIntoView({ block: 'center' }), 60);
    }
  };
  const libraryCard = (
    <div className="bz-card bz-ai-library" data-testid="prompt-library-list">
      <div className="bz-card-h">
        <h3>Prompt library</h3>
        <button type="button" className="bz-pill" onClick={() => editPrompt()} title="Add a custom prompt in the Prompts tab">
          <Plus className="w-3.5 h-3.5" /> New
        </button>
      </div>
      <div className="bz-list">
        {PROMPTS.map((m, k) => (
          <div className="bz-list-r" key={m.field}>
            <span className="bz-dot" style={{ background: LIB_DOTS[k % LIB_DOTS.length] }} />
            <div className="bz-tx">
              <b>{m.label}</b>
              <small>{isOverwritten(m.field) ? 'Built-in, edited' : 'Built-in'}</small>
            </div>
            <button type="button" className="bz-ic" title={`Edit ${m.label}`} aria-label={`Edit ${m.label}`} onClick={() => editPrompt(m.field)}>
              <Pencil className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
        {customPrompts.map((c, k) => (
          <div className="bz-list-r" key={`c${c.id}`}>
            <span className="bz-dot" style={{ background: LIB_DOTS[(PROMPTS.length + k) % LIB_DOTS.length] }} />
            <div className="bz-tx">
              <b>{c.name}</b>
              <small>Custom</small>
            </div>
            <button type="button" className="bz-ic" title={`Edit ${c.name}`} aria-label={`Edit ${c.name}`} onClick={() => editPrompt()}>
              <Pencil className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );

  const tabBtn = (id: Tab, icon: React.ReactNode, label: string, chips?: React.ReactNode) => (
    <button
      role="tab"
      aria-selected={tab === id}
      onClick={() => setTab(id)}
      className={`-mb-px flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
        tab === id
          ? 'border-primary text-primary'
          : 'border-transparent text-apple-gray-500 hover:text-apple-gray-800 hover:border-apple-gray-300'
      }`}
    >
      {icon}
      {label}
      {chips}
    </button>
  );

  const countChip = (value: string | number, tone: 'neutral' | 'warning' = 'neutral') => (
    <span
      className={`text-[11px] font-semibold rounded-full px-1.5 py-px ${
        tone === 'warning' ? 'bg-warning-light text-warning-dark' : 'bg-apple-gray-100 text-apple-gray-600'
      }`}
    >
      {value}
    </span>
  );

  return (
    <div className={`space-y-5 ${bubble ? 'bz-ai' : ''}`}>
      <SectionHeader
        title={bubble ? 'AI & prompts' : 'AI / Ollama'}
        description={bubble ? 'Everything runs on your Mac through Ollama.' : 'Connect Ollama, choose the models and manage the prompts behind every AI feature.'}
        badge={bubble ? (
          <span className={`bz-status ${connected ? '' : 'bz-status-off'}`} title={connected ? `${modelCount} model${modelCount === 1 ? '' : 's'} available` : 'Ollama not reachable'}>
            ● {connected ? 'Ollama connected' : 'Ollama disconnected'}
          </span>
        ) : (
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
              connected ? 'bg-success-light text-success' : 'bg-error-light text-error'
            }`}
            title={connected ? `${modelCount} model${modelCount === 1 ? '' : 's'} available` : 'Ollama not reachable'}
          >
            {connected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {connected ? `Connected · ${modelCount} model${modelCount === 1 ? '' : 's'}` : 'Disconnected'}
          </span>
        )}
        actions={
          autoSaveStatus === 'saving' ? (
            <span className="flex items-center gap-1 text-sm text-apple-gray-500"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Saving…</span>
          ) : autoSaveStatus === 'saved' ? (
            <span className="flex items-center gap-1 text-sm text-success"><Check className="w-3.5 h-3.5" /> Saved</span>
          ) : undefined
        }
      />

      <div role="tablist" aria-label="AI settings" className="bz-seg flex items-center border-b border-apple-gray-200">
        {tabBtn('connection', <Server className="w-4 h-4" />, 'Connection & Models', countChip(modelCount))}
        {tabBtn(
          'prompts',
          <MessageSquareText className="w-4 h-4" />,
          'Prompts',
          <>
            {countChip(PROMPTS.length)}
            {overwrittenCount > 0 && countChip(`${overwrittenCount} overwritten`, 'warning')}
          </>
        )}
      </div>

      {/* ── TAB: Connection & Models ─────────────────────────────── */}
      {tab === 'connection' && (
        <div className="space-y-5">
          {bubble && (
            <div className="bz-ai-board">
              <div className="bz-card bz-ai-models">
                <div className="bz-card-h"><h3>Models</h3></div>
                <div className="bz-srow bz-srow-col">
                  <div className="bz-tx"><b>Ollama address</b><small>{connected ? `Connected, ${modelCount} model${modelCount === 1 ? '' : 's'} available` : 'Not reachable: start Ollama, then Test'}</small></div>
                  <div className="bz-ctl">
                    <input
                      type="text"
                      value={ollamaUrl}
                      onChange={(e) => setOllamaUrl(e.target.value)}
                      aria-label="Ollama base URL"
                      placeholder="http://localhost:11434"
                    />
                    <button type="button" onClick={onTestConnection} disabled={testing} className="bz-pill">
                      <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} /> Test
                    </button>
                  </div>
                </div>
                <div className="bz-srow">
                  <div className="bz-tx"><b>Chat model</b><small>Summaries, rewrite, titles, reports and chat</small></div>
                  <div className="bz-ctl bz-ctl-model"><ModelSelect value={chatModel} onChange={setChatModel} installed={installedModels} /></div>
                </div>
                <div className="bz-srow">
                  <div className="bz-tx"><b>Embedding model</b><small>Search and related notes</small></div>
                  <div className="bz-ctl bz-ctl-model"><ModelSelect value={embeddingModel} onChange={setEmbeddingModel} installed={installedModels} /></div>
                </div>
              </div>
              {libraryCard}
            </div>
          )}
          {!bubble && (<>
          {/* Connection */}
          <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
            <h3 className="text-base font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
              <Wifi className="w-4 h-4 text-apple-gray-400" /> Ollama Connection
            </h3>
            <label className="block text-sm font-medium text-apple-gray-700 mb-1">Base URL</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={ollamaUrl}
                onChange={(e) => setOllamaUrl(e.target.value)}
                className="flex-1 px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
                placeholder="http://localhost:11434"
              />
              <button
                onClick={onTestConnection}
                disabled={testing}
                className="px-4 py-2 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg hover:bg-apple-gray-200 transition-colors disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {testing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                Test
              </button>
            </div>
            <div className="mt-3 flex items-center gap-2 text-sm">
              {connected ? (
                <span className="flex items-center gap-1.5 text-success"><Check className="w-4 h-4" /> Connected — {modelCount} model{modelCount === 1 ? '' : 's'} available</span>
              ) : (
                <span className="flex items-center gap-1.5 text-error"><X className="w-4 h-4" /> Disconnected — start Ollama, then Test</span>
              )}
            </div>
          </div>

          {/* Model Selection */}
          <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
            <h3 className="text-base font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
              <Cpu className="w-4 h-4 text-apple-gray-400" /> Model Selection
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-apple-gray-700 mb-1">Chat Model</label>
                <ModelSelect value={chatModel} onChange={setChatModel} installed={installedModels} />
              </div>
              <div>
                <label className="block text-sm font-medium text-apple-gray-700 mb-1">Embedding Model</label>
                <ModelSelect value={embeddingModel} onChange={setEmbeddingModel} installed={installedModels} />
              </div>
            </div>
          </div>

          </>)}

          <AgentProvidersCard />

          <FeatureModelsCard />

          {/* Background vector indexing status */}
          <IndexHealthCard />

          {/* Installed Models */}
          <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
            <h3 className="text-base font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-apple-gray-400" /> Installed Models
              {connected && (
                <span className="ml-auto text-xs font-normal text-apple-gray-500">
                  {modelCount} model{modelCount === 1 ? '' : 's'} on disk
                </span>
              )}
            </h3>
            {!connected ? (
              <p className="text-sm text-apple-gray-500">Connect to Ollama to see installed models.</p>
            ) : modelCount === 0 ? (
              <p className="text-sm text-apple-gray-500">No models installed yet. Pull one below.</p>
            ) : (
              <div className="space-y-2">
                {installedModels.map((model) => {
                  const isChat = sameModel(model, chatModel);
                  const isEmbed = sameModel(model, embeddingModel);
                  return (
                    <div
                      key={model}
                      className="bz-model-row flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border border-apple-gray-200 bg-apple-gray-50"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span className="text-sm font-medium text-apple-gray-900 truncate">{model}</span>
                        {isChat && (
                          <span className="text-[11px] font-semibold bg-apple-blue-100 text-apple-blue-700 px-1.5 py-px rounded-full whitespace-nowrap bz-chip-sky">Chat</span>
                        )}
                        {isEmbed && (
                          <span className="text-[11px] font-semibold bg-purple-100 text-purple-700 px-1.5 py-px rounded-full whitespace-nowrap bz-chip-lilac">Embed</span>
                        )}
                      </div>
                      <button
                        onClick={() => onDeleteModel(model)}
                        title={`Remove ${model}`}
                        className="p-1.5 text-apple-gray-400 hover:text-error hover:bg-error-light rounded-lg transition-colors flex-shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Download Models */}
          <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
            <h3 className="text-base font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
              <Download className="w-4 h-4 text-apple-gray-400" /> Download Models
            </h3>

            {/* Custom pull input */}
            <div className="flex gap-2 mb-5">
              <input
                type="text"
                value={customModelName}
                onChange={(e) => setCustomModelName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleCustomModelDownload(); }}
                className="flex-1 px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
                placeholder="Pull any model, e.g. qwen2.5:14b"
              />
              <button
                onClick={handleCustomModelDownload}
                disabled={!customModelName.trim() || downloadingModel !== null}
                className="px-4 py-2 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-hover disabled:opacity-50 inline-flex items-center gap-2"
              >
                {downloadingModel === customModelName ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                Pull
              </button>
            </div>

            {/* Ranked model table */}
            <div className="bz-table overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-apple-gray-200">
                    <th className="text-left text-xs font-semibold text-apple-gray-500 pb-2 pr-3 whitespace-nowrap">Rank</th>
                    <th className="text-left text-xs font-semibold text-apple-gray-500 pb-2 pr-4 whitespace-nowrap">Model</th>
                    <th className="text-left text-xs font-semibold text-apple-gray-500 pb-2 pr-4 whitespace-nowrap">Ollama</th>
                    <th className="text-center text-xs font-semibold text-apple-gray-500 pb-2 px-2 whitespace-nowrap">DE</th>
                    <th className="text-center text-xs font-semibold text-apple-gray-500 pb-2 px-2 whitespace-nowrap">EN</th>
                    <th className="text-center text-xs font-semibold text-apple-gray-500 pb-2 px-2 whitespace-nowrap">Summary</th>
                    <th className="text-center text-xs font-semibold text-apple-gray-500 pb-2 px-2 whitespace-nowrap">Long Context</th>
                    <th className="text-center text-xs font-semibold text-apple-gray-500 pb-2 px-2 whitespace-nowrap leading-tight">Speed on<br/>M4 Max</th>
                    <th className="text-center text-xs font-semibold text-apple-gray-500 pb-2 px-2 whitespace-nowrap">Overall</th>
                    <th className="pb-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {recommendedModels.map((model) => {
                    const installed = isModelInstalled(model.name);
                    const installedName = getInstalledModelName(model.name);
                    const isEmbed = model.rank === null;

                    const Stars = ({ n }: { n: number | null }) => {
                      if (n === null) return <span className="text-apple-gray-300 text-xs">—</span>;
                      return (
                        <span className="inline-flex gap-px leading-none">
                          {[1,2,3,4,5].map((i) => (
                            <span key={i} style={{fontSize:'13px'}} className={i <= n ? 'text-yellow-400' : 'text-apple-gray-200'}>
                              {i <= n ? '★' : '☆'}
                            </span>
                          ))}
                        </span>
                      );
                    };

                    return (
                      <tr
                        key={model.name}
                        className={`border-b border-apple-gray-100 last:border-0 transition-colors ${
                          installed ? 'bg-green-50' : 'hover:bg-apple-gray-50'
                        }`}
                      >
                        {/* Rank */}
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          {isEmbed ? (
                            <span className="text-xs text-apple-gray-400">—</span>
                          ) : (
                            <span className="font-medium text-apple-gray-700 tabular-nums">
                              {model.medal ? `${model.medal} ` : ''}{model.rank}
                            </span>
                          )}
                        </td>

                        {/* Model label */}
                        <td className="py-2.5 pr-4">
                          <div className="font-medium text-apple-gray-900 whitespace-nowrap">
                            {model.label || model.name}
                          </div>
                          {!isEmbed && (
                            <div className="text-[11px] text-apple-gray-400 mt-px">{model.size}</div>
                          )}
                        </td>

                        {/* Ollama name */}
                        <td className="py-2.5 pr-4">
                          <code className="text-[11px] bg-apple-gray-100 text-apple-gray-700 px-1.5 py-0.5 rounded font-mono whitespace-nowrap">
                            {model.name}
                          </code>
                        </td>

                        {/* Star columns */}
                        <td className="py-2.5 px-2 text-center"><Stars n={model.de} /></td>
                        <td className="py-2.5 px-2 text-center"><Stars n={model.en} /></td>
                        <td className="py-2.5 px-2 text-center"><Stars n={model.summary} /></td>
                        <td className="py-2.5 px-2 text-center"><Stars n={model.long_context} /></td>
                        <td className="py-2.5 px-2 text-center"><Stars n={model.speed} /></td>

                        {/* Overall score */}
                        <td className="py-2.5 px-2 text-center">
                          {model.overall ? (
                            <span className="font-semibold text-apple-gray-900 tabular-nums whitespace-nowrap">{model.overall}</span>
                          ) : (
                            <span className="text-apple-gray-300 text-xs">—</span>
                          )}
                        </td>

                        {/* Action button */}
                        <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                          {installed ? (
                            <div className="flex items-center justify-end gap-2">
                              <span className="text-xs text-success flex items-center gap-1">
                                <Check className="w-3 h-3" /> Installed
                              </span>
                              <button
                                onClick={() => onDeleteModel(installedName || model.name)}
                                title={`Remove ${installedName || model.name}`}
                                className="p-1.5 text-error hover:bg-error-light rounded-lg transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => onDownloadModel(model.name)}
                              disabled={downloadingModel !== null}
                              className="px-2.5 py-1 text-xs font-medium bg-primary text-white rounded-lg hover:bg-primary-hover disabled:opacity-50 inline-flex items-center gap-1"
                            >
                              {downloadingModel === model.name
                                ? (<><RefreshCw className="w-3 h-3 animate-spin" /> Downloading…</>)
                                : (<><Download className="w-3 h-3" /> Download</>)}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── TAB: Prompts ─────────────────────────────────────────── */}
      {tab === 'prompts' && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-apple-gray-200 bg-surface p-4">
              <div className="text-sm font-semibold text-apple-gray-900 mb-1">System prompts</div>
              <p className="text-xs text-apple-gray-500">
                They ship with Bublex and stay editable. A changed one is marked <em>Overwritten</em> and can be restored to its default at any time.
              </p>
            </div>
            <div className="rounded-xl border border-apple-gray-200 bg-surface p-4">
              <div className="text-sm font-semibold text-apple-gray-900 mb-1">Custom prompts</div>
              <p className="text-xs text-apple-gray-500">
                Add your own per group, with German / English variants, and pick which prompt each AI feature uses. A custom prompt is offered wherever a feature of its group appears.
              </p>
            </div>
          </div>

          {!promptManagement && (
            <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-warning bg-warning-light/40 px-4 py-3 text-sm text-apple-gray-700">
              <AlertTriangle className="w-4 h-4 flex-shrink-0 text-warning-dark" />
              <span className="flex-1 min-w-[16rem]">
                <strong>Prompt management is switched off.</strong> System prompts stay editable here, but custom prompts, per-feature assignment and the prompt selector in the AI feature boxes are unavailable.
              </span>
              {onOpenAdmin && (
                <button onClick={onOpenAdmin} className="px-3 py-1.5 text-xs font-medium rounded-lg bg-surface border border-apple-gray-300 text-apple-gray-800 hover:bg-apple-gray-100">
                  Open Admin → Features
                </button>
              )}
            </div>
          )}

          {/* Toolbar: search + reset all */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-apple-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search prompts by name or content…"
                className="w-full pl-9 pr-8 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
              />
              {query && (
                <button onClick={() => setQuery('')} title="Clear" className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-apple-gray-400 hover:text-apple-gray-700 rounded">
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              onClick={() => setOpen(new Set(filtered.map((m) => m.field)))}
              disabled={!prompts}
              className="px-3 py-2 text-xs font-medium text-apple-gray-600 bg-apple-gray-50 border border-apple-gray-200 rounded-lg hover:bg-apple-gray-100 disabled:opacity-50 transition-colors"
            >
              Expand all
            </button>
            <button
              onClick={() => setOpen(new Set())}
              disabled={!prompts}
              className="px-3 py-2 text-xs font-medium text-apple-gray-600 bg-apple-gray-50 border border-apple-gray-200 rounded-lg hover:bg-apple-gray-100 disabled:opacity-50 transition-colors"
            >
              Collapse all
            </button>
            <button
              onClick={() => setOnlyOverwritten((v) => !v)}
              aria-pressed={onlyOverwritten}
              className={`px-3 py-2 text-xs font-medium border rounded-lg transition-colors ${onlyOverwritten ? 'bg-warning-light text-warning-dark border-warning' : 'text-apple-gray-600 bg-apple-gray-50 border-apple-gray-200 hover:bg-apple-gray-100'}`}
            >
              Overwritten only{overwrittenCount > 0 ? ` (${overwrittenCount})` : ''}
            </button>
            <button
              onClick={handleResetAllPrompts}
              disabled={resettingAll || !prompts}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-apple-gray-700 bg-surface border border-apple-gray-300 rounded-lg hover:bg-apple-gray-100 disabled:opacity-50 transition-colors"
            >
              {resettingAll ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
              Reset all
            </button>
          </div>

          {promptError && (
            <div role="alert" className="mb-4 flex items-center gap-2 text-sm text-error bg-error-light border border-error rounded-lg px-3 py-2">
              <X className="w-4 h-4 flex-shrink-0" /> {promptError}
            </div>
          )}

          {!prompts ? (
            <div className="flex items-center gap-2 text-sm text-apple-gray-500 py-8 justify-center">
              <RefreshCw className="w-4 h-4 animate-spin" /> Loading prompts…
            </div>
          ) : filtered.length === 0 ? (
            <div className="text-center text-sm text-apple-gray-500 py-10">
              No prompts match “{query}”.
            </div>
          ) : (
            <div className="space-y-5">
              {grouped.map(({ group, items }) => (
                <div key={group}>
                  <h4 className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-400 mb-2">
                    {group}
                    {items.some((m) => isOverwritten(m.field)) && (
                      <span className="ml-2 normal-case tracking-normal text-warning-dark">· {items.filter((m) => isOverwritten(m.field)).length} overwritten</span>
                    )}
                  </h4>
                  <div className="space-y-2">
                    {items.map((meta) => {
                      const value = prompts[meta.field];
                      const isSaving = savingField === meta.field;
                      const isSaved = savedField === meta.field;
                      const isCritiquing = critiquingField === meta.field;
                      const critique = critiques[meta.field];
                      const isOpen = open.has(meta.field) || !!q; // search auto-expands
                      return (
                        <div key={meta.field} id={`prompt-${meta.field}`} className="bz-pcard rounded-xl border border-apple-gray-200 overflow-hidden">
                          {/* Collapsible header */}
                          <button
                            onClick={() => toggleOpen(meta.field)}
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
                            {isOverwritten(meta.field)
                              ? <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-warning-light text-warning-dark flex-shrink-0" title="You changed this system prompt from its shipped default">Overwritten</span>
                              : <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-apple-gray-100 text-apple-gray-500 flex-shrink-0" title="Shipped default">System default</span>}
                            <span className="text-[11px] text-apple-gray-400 tabular-nums flex-shrink-0">{(value || '').length} chars</span>
                          </button>

                          {/* Body */}
                          {isOpen && (
                            <div className="px-4 pb-4 pt-0 space-y-3 border-t border-apple-gray-100 bg-apple-gray-50/40">
                              <p className="text-xs text-apple-gray-500 pt-3">{meta.description}</p>
                              <SmartTextarea autoGrow={false}
                                value={value}
                                onChange={(e) => setPromptValue(meta.field, e.target.value)}
                                spellCheck={false}
                                className="w-full px-3 py-2 text-[13px] leading-relaxed bg-surface border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 font-mono"
                                rows={meta.rows}
                              />
                              <div className="flex items-center gap-2 flex-wrap">
                                <button
                                  onClick={() => handleSavePrompt(meta.field)}
                                  disabled={isSaving}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-primary text-white rounded-lg hover:bg-primary-hover disabled:opacity-50 transition-colors"
                                >
                                  {isSaving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : isSaved ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
                                  {isSaved ? 'Saved' : 'Save'}
                                </button>
                                <button
                                  onClick={() => handleCritique(meta.field)}
                                  disabled={isCritiquing}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-apple-blue-600 bg-apple-blue-50 border border-apple-blue-200 rounded-lg hover:bg-apple-blue-100 disabled:opacity-50 transition-colors"
                                >
                                  {isCritiquing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                                  {isCritiquing ? 'Checking…' : 'Deep check / Improve'}
                                </button>
                                {isOverwritten(meta.field) && (
                                  <>
                                    <button
                                      onClick={() => handleRestoreDefault(meta.field)}
                                      disabled={restoringField === meta.field}
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-apple-gray-700 bg-surface border border-apple-gray-300 rounded-lg hover:bg-apple-gray-100 disabled:opacity-50 transition-colors"
                                    >
                                      {restoringField === meta.field ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                                      Restore default
                                    </button>
                                    <button
                                      onClick={() => setShowDefault((prev) => { const next = new Set(prev); next.has(meta.field) ? next.delete(meta.field) : next.add(meta.field); return next; })}
                                      className="px-3 py-1.5 text-xs font-medium text-apple-gray-600 hover:underline"
                                    >
                                      {showDefault.has(meta.field) ? 'Hide default' : 'Compare with default'}
                                    </button>
                                  </>
                                )}
                              </div>
                              {isOverwritten(meta.field) && showDefault.has(meta.field) && systemInfo[meta.field] && (
                                <div className="rounded-lg border border-apple-gray-200 bg-apple-gray-50 p-3">
                                  <div className="text-[11px] font-semibold text-apple-gray-500 mb-1">Shipped default</div>
                                  <pre className="whitespace-pre-wrap break-words text-xs text-apple-gray-600 font-mono">{systemInfo[meta.field].default_body}</pre>
                                </div>
                              )}
                              {critique && (
                                <div className="rounded-lg border border-apple-blue-200 bg-apple-blue-50 p-3">
                                  <div className="flex items-center justify-between gap-2 mb-1.5">
                                    <span className="flex items-center gap-1.5 text-xs font-semibold text-apple-blue-700"><Sparkles className="w-3.5 h-3.5" /> Suggestions</span>
                                    <button onClick={() => setCritiques((p) => ({ ...p, [meta.field]: undefined }))} title="Dismiss" className="p-0.5 text-apple-blue-400 hover:text-apple-blue-700 rounded">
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
                    })}
                    {featureEnabled('prompt_management') && Array.from(new Set(items.map((m) => applicationOf(m.field)).filter((a): a is string => !!a))).map((appKey) => {
                      const app = apps.find((a) => a.key === appKey);
                      return app ? (
                        <PromptLibraryPanel
                          key={appKey}
                          app={app}
                          prompts={customPrompts.filter((p) => p.application === appKey)}
                          assignment={assignments.find((a) => a.application === appKey)}
                          onChanged={reloadLibrary}
                          onError={setPromptError}
                        />
                      ) : null;
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
