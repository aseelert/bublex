/**
 * Settings → AI → Models: the Ollama address with the chat and embedding model, the installed models and
 * Download models (ranked list and "pull any model"). The card "AI on or off" sits above it (AISettingsSection).
 * While AI is switched off Ollama is not asked (GET /api/ai-settings/ollama-status answers reason "ai_off"), so the
 * cards say so instead of "not reachable", and Test, Pull, Download and Remove wait until AI is on again.
 */
import { useState } from 'react';
import { Check, Download, HardDrive, Power, RefreshCw, Trash2 } from 'lucide-react';
import type { OllamaConnectionStatus, RecommendedModel } from '../../../services/api';
import { sameModel } from '../../../utils/models';
import { ModelSelect } from './ModelSelect';

const OFF_HINT = 'AI is switched off: Bublex does not contact Ollama. Switch AI on above to see and change the models.';

export interface AiModelsTabProps {
  ollamaUrl: string;
  setOllamaUrl: (url: string) => void;
  ollamaStatus: OllamaConnectionStatus | null;
  testing: boolean;
  onTestConnection: () => Promise<void>;
  chatModel: string;
  setChatModel: (model: string) => void;
  embeddingModel: string;
  setEmbeddingModel: (model: string) => void;
  recommendedModels: RecommendedModel[];
  downloadingModel: string | null;
  onDownloadModel: (modelName: string) => Promise<void>;
  onDeleteModel: (modelName: string) => Promise<void>;
  isModelInstalled: (modelName: string) => boolean;
  getInstalledModelName: (modelName: string) => string | null;
}

function Stars({ n }: { n: number | null }) {
  if (n === null) return <span className="text-apple-gray-300 text-xs">—</span>;
  return (
    <span className="inline-flex gap-px leading-none">
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} style={{ fontSize: '13px' }} className={i <= n ? 'text-yellow-400' : 'text-apple-gray-200'}>
          {i <= n ? '★' : '☆'}
        </span>
      ))}
    </span>
  );
}

export function AiModelsTab({
  ollamaUrl, setOllamaUrl, ollamaStatus, testing, onTestConnection,
  chatModel, setChatModel, embeddingModel, setEmbeddingModel,
  recommendedModels, downloadingModel, onDownloadModel, onDeleteModel, isModelInstalled, getInstalledModelName,
}: AiModelsTabProps) {
  const [customModelName, setCustomModelName] = useState('');
  const aiOff = ollamaStatus?.reason === 'ai_off';
  const connected = !!ollamaStatus?.connected;
  // Ollama can list the same tag twice; show each model once.
  const installedModels = Array.from(new Set(ollamaStatus?.available_models ?? []));
  const modelCount = installedModels.length;

  const pullCustom = () => {
    if (customModelName.trim()) {
      onDownloadModel(customModelName.trim());
      setCustomModelName('');
    }
  };

  return (
    <div className="space-y-5">
      <div className="bz-ai-board">
        <div className="bz-card bz-ai-models">
          <div className="bz-card-h"><h3 id="sc-ai-models">Models</h3></div>
          {aiOff && (
            <div className="bz-note" role="status" data-testid="ai-models-off">
              <Power className="w-4 h-4 flex-shrink-0" />
              <div><b>AI is switched off</b><small>Bublex does not contact Ollama, not even to check whether it runs. The saved models stay as they are.</small></div>
            </div>
          )}
          <div className="bz-srow bz-srow-col">
            <div className="bz-tx">
              <b>Ollama address</b>
              <small>{aiOff ? 'Not checked while AI is switched off' : connected ? `Connected, ${modelCount} model${modelCount === 1 ? '' : 's'} available` : 'Not reachable: start Ollama, then Test'}</small>
            </div>
            <div className="bz-ctl">
              <input
                type="text"
                value={ollamaUrl}
                onChange={(e) => setOllamaUrl(e.target.value)}
                aria-label="Ollama base URL"
                placeholder="http://localhost:11434"
              />
              <button type="button" onClick={onTestConnection} disabled={testing || aiOff} className="bz-pill" title={aiOff ? OFF_HINT : 'Test the connection to Ollama'}>
                <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} /> Test
              </button>
            </div>
          </div>
          <div className="bz-srow">
            <div className="bz-tx"><b>Chat model</b><small>Summaries, rewrite, titles, reports and chat</small></div>
            <div className="bz-ctl bz-ctl-model"><ModelSelect value={chatModel} onChange={setChatModel} installed={installedModels} unchecked={aiOff} title={aiOff ? OFF_HINT : undefined} /></div>
          </div>
          <div className="bz-srow">
            <div className="bz-tx"><b>Embedding model</b><small>Search and related notes</small></div>
            <div className="bz-ctl bz-ctl-model"><ModelSelect value={embeddingModel} onChange={setEmbeddingModel} installed={installedModels} unchecked={aiOff} title={aiOff ? OFF_HINT : undefined} /></div>
          </div>
        </div>

        <div className="bz-card bz-ai-installed">
          <div className="bz-card-h">
            <h3 id="sc-installed-models" className="flex items-center gap-2"><HardDrive className="w-4 h-4 text-apple-gray-400" /> Installed models</h3>
            {connected && <span className="bz-cnt" title="Models on disk">{modelCount}</span>}
          </div>
          {aiOff ? (
            <p className="bz-sub">{OFF_HINT}</p>
          ) : !connected ? (
            <p className="bz-sub">Connect to Ollama to see installed models.</p>
          ) : modelCount === 0 ? (
            <p className="bz-sub">No models installed yet. Pull one below.</p>
          ) : (
            <div className="bz-list">
              {installedModels.map((model) => {
                const isChat = sameModel(model, chatModel);
                const isEmbed = sameModel(model, embeddingModel);
                return (
                  <div key={model} className="bz-model-row flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-sm font-medium text-apple-gray-900 truncate" title={model}>{model}</span>
                      {isChat && <span className="bz-chip bz-chip-sky">Chat</span>}
                      {isEmbed && <span className="bz-chip bz-chip-lilac">Embed</span>}
                    </div>
                    <button type="button" onClick={() => onDeleteModel(model)} title={`Remove ${model}`} aria-label={`Remove ${model}`} className="bz-ic">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="bz-card bz-ai-download">
        <div className="bz-card-h">
          <h3 id="sc-download-models" className="flex items-center gap-2"><Download className="w-4 h-4 text-apple-gray-400" /> Download models</h3>
        </div>
        {aiOff && <p className="bz-sub">{OFF_HINT}</p>}
        <div className="flex gap-2 mb-4">
          <input
            type="text"
            value={customModelName}
            onChange={(e) => setCustomModelName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !aiOff) pullCustom(); }}
            className="flex-1 px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
            placeholder="Pull any model, e.g. qwen2.5:14b"
            aria-label="Model to pull"
          />
          <button
            type="button"
            onClick={pullCustom}
            disabled={!customModelName.trim() || downloadingModel !== null || aiOff}
            className="px-4 py-2 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-hover disabled:opacity-50 inline-flex items-center gap-2"
          >
            {downloadingModel === customModelName ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Pull
          </button>
        </div>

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
                <th className="text-center text-xs font-semibold text-apple-gray-500 pb-2 px-2 whitespace-nowrap leading-tight">Speed on<br />M4 Max</th>
                <th className="text-center text-xs font-semibold text-apple-gray-500 pb-2 px-2 whitespace-nowrap">Overall</th>
                <th className="pb-2"></th>
              </tr>
            </thead>
            <tbody>
              {recommendedModels.map((model) => {
                const installed = isModelInstalled(model.name);
                const installedName = getInstalledModelName(model.name);
                const isEmbed = model.rank === null;
                return (
                  <tr key={model.name} className={`border-b border-apple-gray-100 last:border-0 transition-colors ${installed ? 'bg-green-50' : 'hover:bg-apple-gray-50'}`}>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      {isEmbed ? <span className="text-xs text-apple-gray-400">—</span> : (
                        <span className="font-medium text-apple-gray-700 tabular-nums">{model.medal ? `${model.medal} ` : ''}{model.rank}</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-4">
                      <div className="font-medium text-apple-gray-900 whitespace-nowrap">{model.label || model.name}</div>
                      {!isEmbed && <div className="text-[11px] text-apple-gray-400 mt-px">{model.size}</div>}
                    </td>
                    <td className="py-2.5 pr-4">
                      <code className="bz-model-tag text-[11px] bg-apple-gray-100 text-apple-gray-700 px-1.5 py-0.5 rounded font-mono">{model.name}</code>
                    </td>
                    <td className="py-2.5 px-2 text-center"><Stars n={model.de} /></td>
                    <td className="py-2.5 px-2 text-center"><Stars n={model.en} /></td>
                    <td className="py-2.5 px-2 text-center"><Stars n={model.summary} /></td>
                    <td className="py-2.5 px-2 text-center"><Stars n={model.long_context} /></td>
                    <td className="py-2.5 px-2 text-center"><Stars n={model.speed} /></td>
                    <td className="py-2.5 px-2 text-center">
                      {model.overall ? <span className="font-semibold text-apple-gray-900 tabular-nums whitespace-nowrap">{model.overall}</span> : <span className="text-apple-gray-300 text-xs">—</span>}
                    </td>
                    <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                      {installed ? (
                        <div className="flex items-center justify-end gap-2">
                          <span className="text-xs text-success flex items-center gap-1"><Check className="w-3 h-3" /> Installed</span>
                          <button
                            type="button"
                            onClick={() => onDeleteModel(installedName || model.name)}
                            title={`Remove ${installedName || model.name}`}
                            aria-label={`Remove ${installedName || model.name}`}
                            className="p-1.5 text-error hover:bg-error-light rounded-lg transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onDownloadModel(model.name)}
                          disabled={downloadingModel !== null || aiOff}
                          title={aiOff ? OFF_HINT : undefined}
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
  );
}
