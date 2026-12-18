import { useEffect, useState } from 'react';
import { getFeatureModels, getAISettings } from '../services/api/ai-settings.api';
import type { FeatureModelsResponse } from '../services/api/ai-settings.api';

/**
 * Which provider and model an AI feature uses. One request per page load, shared by
 * every pill. If the endpoint is missing (older backend) or fails, the feature is
 * shown as using the local model (the Ollama chat model from the AI settings).
 */
let cache: FeatureModelsResponse | null = null;
let localModel: string | null = null;
let inflight: Promise<void> | null = null;
let failed = false;
const listeners = new Set<() => void>();

function load(force = false): Promise<void> {
  if (inflight && !force) return inflight;
  inflight = getFeatureModels()
    .then((r) => { cache = r; failed = false; })
    .catch(() => {
      failed = true;
      return getAISettings().then((s) => { localModel = s.chat_model; }).catch(() => {});
    })
    .finally(() => { inflight = null; listeners.forEach((l) => l()); });
  return inflight;
}

/** Test helper and refresh after the settings card saved. */
export function resetFeatureModelCache() {
  cache = null; localModel = null; inflight = null; failed = false;
}
export function refreshFeatureModels() { return load(true); }

if (typeof window !== 'undefined') {
  window.addEventListener('feature-models-changed', () => { load(true); });
}

export interface FeatureModelInfo {
  /** "Claude", "Ollama" ... */
  provider: string;
  model: string | null;
  external: boolean;
  /** false until the first response arrived */
  ready: boolean;
}

export function useFeatureModel(featureId: string): FeatureModelInfo {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    if (!cache && !failed) void load();
    return () => { listeners.delete(l); };
  }, []);

  if (cache) {
    const f = cache.features.find((x) => x.id === featureId);
    const providerId = cache.enabled ? (f?.effective_provider_id ?? f?.provider_id) : f?.provider_id;
    const modelName = cache.enabled ? (f?.effective_model ?? f?.model ?? null) : (f?.model ?? null);
    const p = providerId ? cache.providers.find((x) => x.id === providerId) : undefined;
    if (cache.enabled && f && p && p.kind !== 'ollama') {
      return { provider: p.label, model: modelName, external: true, ready: true };
    }
    const ollama = p ?? cache.providers.find((x) => x.kind === 'ollama');
    return { provider: ollama?.label ?? 'Ollama', model: (cache.enabled ? f?.model : null) ?? f?.model ?? localModel, external: false, ready: true };
  }
  return { provider: 'Ollama', model: localModel, external: false, ready: failed };
}
