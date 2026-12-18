/**
 * Settings → AI & prompts: five tabs (utils/settings/aiSettingsTabs.ts), kept in `?tab=` by SettingsTabs.
 *   Models       the card "AI on or off" first (aiSwitchesLink lands here), then models, installed, download
 *   Per feature  which provider and model each AI feature uses (FeatureModelsCard)
 *   Providers    external AI providers (AgentProvidersCard)
 *   Search index the search index model and the index health (EmbeddingProviderCard, IndexHealthCard)
 *   Prompts      system and custom prompts, grouped by feature (AiPromptsTab; state in useAiPrompts)
 * "Find a setting" opens the right tab through the card → tab map in settingsSearch.ts.
 */
import { useEffect } from 'react';
import { Binary, Check, Cpu, MessageSquareText, Plug, RefreshCw, Route } from 'lucide-react';
import type { OllamaConnectionStatus, RecommendedModel } from '../../../services/api';
import { useFeatureFlags } from '../../../hooks/useFeatureFlags';
import { SectionHeader } from './SectionHeader';
import { IndexHealthCard } from './IndexHealthCard';
import { EmbeddingProviderCard } from './EmbeddingProviderCard';
import { FeatureModelsCard } from './FeatureModelsCard';
import { AgentProvidersCard } from './AgentProvidersCard';
import { AiSwitchesCard } from './AiSwitchesCard';
import { AiModelsTab } from './AiModelsTab';
import { AiPromptsTab } from './AiPromptsTab';
import { useAiPrompts } from './useAiPrompts';
import { SettingsTabs, SettingsTabPanel, useSettingsTab, type SettingsTabItem } from '../SettingsTabs';
import { scrollToCard } from '../settingsSearch';
import { AI_SWITCHES_CARD_ID } from '../../../utils/settings/aiSwitchesLink';
import { AI_DEFAULT_TAB, AI_TAB_IDS } from '../../../utils/settings/aiSettingsTabs';
import { PROMPTS } from '../../../utils/settings/aiPrompts';

export { ModelSelect } from './ModelSelect';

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
  // Prompts tab loads/saves the full set of prompt fields on its own).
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

  /** Set (a new value per link) when the page was opened with the link to the card "AI on or off". */
  focusSwitches?: string | null;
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
  focusSwitches = null,
}: AISettingsSectionProps) {
  const [tab, setTab] = useSettingsTab({ scope: 'ai', tabs: AI_TAB_IDS, defaultTab: AI_DEFAULT_TAB });
  // A link to the card "AI on or off" (/settings?section=ai&anchor=ai-switches): show its tab, scroll and flash it
  useEffect(() => {
    if (!focusSwitches) return undefined;
    setTab(AI_DEFAULT_TAB);
    return scrollToCard(AI_SWITCHES_CARD_ID);
  }, [focusSwitches, setTab]);

  const prompts = useAiPrompts();
  const featureEnabled = useFeatureFlags();
  const promptManagement = featureEnabled('prompt_management');

  const aiOff = ollamaStatus?.reason === 'ai_off';
  const connected = !!ollamaStatus?.connected;
  const modelCount = new Set(ollamaStatus?.available_models ?? []).size;

  const tabs: SettingsTabItem[] = [
    { id: 'models', label: <><Cpu className="w-3.5 h-3.5" aria-hidden="true" /> Models</>, count: connected ? modelCount : undefined, title: 'AI on or off, Ollama, installed and downloadable models' },
    { id: 'features', label: <><Route className="w-3.5 h-3.5" aria-hidden="true" /> Per feature</>, title: 'Which provider and model each AI feature uses' },
    { id: 'providers', label: <><Plug className="w-3.5 h-3.5" aria-hidden="true" /> Providers</>, title: 'External AI providers: Claude, OpenAI-compatible, Bob Shell' },
    { id: 'index', label: <><Binary className="w-3.5 h-3.5" aria-hidden="true" /> Search index</>, title: 'The model that makes the vectors, and the index health' },
    {
      id: 'prompts',
      label: <><MessageSquareText className="w-3.5 h-3.5" aria-hidden="true" /> Prompts</>,
      count: prompts.overwrittenCount > 0 ? `${prompts.overwrittenCount} overwritten` : PROMPTS.length,
      tone: prompts.overwrittenCount > 0 ? 'warn' : undefined,
      title: 'System and custom prompts, grouped by feature',
    },
  ];

  return (
    <div className="space-y-5 bz-ai">
      <SectionHeader
        title="AI & prompts"
        description="Everything runs on your Mac through Ollama."
        badge={
          aiOff ? (
            <span className="bz-status bz-status-warn" title="Bublex does not contact Ollama while AI is switched off">● AI switched off</span>
          ) : (
            <span className={`bz-status ${connected ? '' : 'bz-status-off'}`} title={connected ? `${modelCount} model${modelCount === 1 ? '' : 's'} available` : 'Ollama not reachable'}>
              ● {connected ? 'Ollama connected' : 'Ollama disconnected'}
            </span>
          )
        }
        actions={
          autoSaveStatus === 'saving' ? (
            <span className="flex items-center gap-1 text-sm text-apple-gray-500"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Saving…</span>
          ) : autoSaveStatus === 'saved' ? (
            <span className="flex items-center gap-1 text-sm text-success"><Check className="w-3.5 h-3.5" /> Saved</span>
          ) : undefined
        }
      />

      <SettingsTabs label="AI settings" idPrefix="ai" tabs={tabs} active={tab} onChange={setTab} />

      <SettingsTabPanel idPrefix="ai" active={tab} className="space-y-5">
        {tab === 'models' && (
          <>
            {/* One switch for all AI, search by meaning and external models: the same flags as Admin → Features */}
            <AiSwitchesCard />
            <AiModelsTab
              ollamaUrl={ollamaUrl}
              setOllamaUrl={setOllamaUrl}
              ollamaStatus={ollamaStatus}
              testing={testing}
              onTestConnection={onTestConnection}
              chatModel={chatModel}
              setChatModel={setChatModel}
              embeddingModel={embeddingModel}
              setEmbeddingModel={setEmbeddingModel}
              recommendedModels={recommendedModels}
              downloadingModel={downloadingModel}
              onDownloadModel={onDownloadModel}
              onDeleteModel={onDeleteModel}
              isModelInstalled={isModelInstalled}
              getInstalledModelName={getInstalledModelName}
            />
          </>
        )}
        {tab === 'features' && <FeatureModelsCard />}
        {tab === 'providers' && <AgentProvidersCard />}
        {tab === 'index' && (
          <>
            {/* Which model makes the vectors: local Ollama or an OpenAI-compatible server (#98) */}
            <EmbeddingProviderCard />
            {/* Background vector indexing status */}
            <IndexHealthCard />
          </>
        )}
        {tab === 'prompts' && <AiPromptsTab state={prompts} promptManagement={promptManagement} onOpenAdmin={onOpenAdmin} />}
      </SettingsTabPanel>
    </div>
  );
}
