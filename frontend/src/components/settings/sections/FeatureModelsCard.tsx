import { useCallback, useEffect, useRef, useState } from 'react';
import { featuresLink } from '../../../utils/settings/featuresLink';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { getFeatureModels, saveFeatureModels } from '../../../services/api/ai-settings.api';
import type { FeatureModelsResponse } from '../../../services/api/ai-settings.api';
import BxSelect from '../../common/BxSelect';

type Routes = Record<string, { provider_id: string | null; model: string | null }>;

/** Settings card: which provider and model each AI feature uses. */
export function FeatureModelsCard() {
  const [data, setData] = useState<FeatureModelsResponse | null>(null);
  const [missing, setMissing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const load = () => { getFeatureModels().then(setData).catch(() => setMissing(true)); };
    load();
    // A provider added or removed in "External AI providers" (or the Bubbler) changes the choices here
    window.addEventListener('agent-providers-changed', load);
    // "External models for AI features" switched in the card "AI on or off" above (or in Admin)
    window.addEventListener('feature-flags-changed', load);
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener('agent-providers-changed', load);
      window.removeEventListener('feature-flags-changed', load);
    };
  }, []);

  const persist = useCallback(async (featureId: string | null, provider_id: string | null, model: string | null) => {
    if (!data) return;
    // featureId null = the global default
    const next: FeatureModelsResponse = {
      ...data,
      default: featureId === null ? { provider_id, model } : data.default,
      features: data.features.map((f) => (f.id === featureId ? { ...f, provider_id, model } : f)),
    };
    setData(next);
    const routes: Routes = {};
    next.features.forEach((f) => { routes[f.id] = { provider_id: f.provider_id, model: f.model }; });
    try {
      const res = featureId === null ? await saveFeatureModels(routes, { provider_id, model }) : await saveFeatureModels(routes);
      setData(res);
      setError(null);
      setSaved(true);
      window.dispatchEvent(new Event('feature-models-changed'));
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setSaved(false), 2000);
    } catch {
      setError('Could not save');
    }
  }, [data]);

  if (missing || !data) return null;

  const providerOf = (id: string | null) => data.providers.find((p) => p.id === id);
  const local = data.providers.find((p) => p.kind === 'ollama');
  const def = data.default ?? { provider_id: null, model: null };
  const defaultProvider = providerOf(def.provider_id) ?? local;
  const defaultModels = defaultProvider?.models ?? [];
  const defaultModel = def.model ?? '';
  const defaultOptions = defaultModel && !defaultModels.includes(defaultModel) ? [defaultModel, ...defaultModels] : defaultModels;
  const defaultExternal = !!defaultProvider && defaultProvider.kind !== 'ollama';
  const anyExternal = defaultExternal || data.features.some((f) => {
    const p = providerOf(f.provider_id);
    return p && p.kind !== 'ollama';
  });

  return (
    <div className="bz-card bz-ai-feature-models" data-testid="feature-models-card">
      <div className="bz-card-h">
        <h3 id="sc-models-per-feature">Models per feature</h3>
        {saved && <span className="bz-status" role="status"><Check className="w-3.5 h-3.5" /> Saved</span>}
        {error && <span className="bz-status bz-status-off" role="alert">{error}</span>}
      </div>
      {!data.enabled && (
        <p className="bz-sub">
          Only the local model is used. Turn on External models for AI features in{' '}
          <Link to={featuresLink('ai_external_features')}>Admin</Link>.
        </p>
      )}
      {data.enabled && anyExternal && (
        <p className="bz-sub">The note text of features set to an external provider is sent to that provider.</p>
      )}
      <div className="bz-srow" data-feature="default">
        <div className="bz-tx">
          <b>Default for all features</b>
          <small>Used by every feature below that is set to Default. Choose a provider here once, for example on a NAS without a strong CPU or graphics card.</small>
        </div>
        <div className="bz-ctl">
          <BxSelect
            className="bz-pill"
            aria-label="Default provider"
            disabled={!data.enabled}
            value={defaultProvider?.id ?? ''}
            onChange={(e) => {
              const np = providerOf(e.target.value);
              persist(null, e.target.value === local?.id ? null : e.target.value || null, np?.models[0] ?? null);
            }}
          >
            {data.providers.map((pr) => <option key={pr.id} value={pr.id}>{pr.label}</option>)}
          </BxSelect>
          <BxSelect
            className="bz-pill"
            aria-label="Default model"
            disabled={!data.enabled}
            value={defaultModel}
            onChange={(e) => persist(null, def.provider_id, e.target.value || null)}
          >
            {!defaultModel && <option value="">Default</option>}
            {defaultOptions.map((m) => <option key={m} value={m}>{m}</option>)}
          </BxSelect>
          <small style={{ color: 'var(--bx-peach-ink, #b45309)', minWidth: 104, visibility: defaultExternal && data.enabled ? 'visible' : 'hidden' }}>Text goes to {defaultProvider?.label}</small>
        </div>
      </div>
      {data.features.map((f) => {
        const usesDefault = !f.provider_id && !f.model;
        const p = usesDefault ? defaultProvider : (providerOf(f.provider_id) ?? local);
        const models = p?.models ?? [];
        const model = usesDefault ? defaultModel : (f.model ?? '');
        const options = model && !models.includes(model) ? [model, ...models] : models;
        const external = !!p && p.kind !== 'ollama';
        return (
          <div className="bz-srow" key={f.id} data-feature={f.id}>
            <div className="bz-tx"><b>{f.label}</b><small>{f.description}</small></div>
            <div className="bz-ctl">
              <BxSelect
                className="bz-pill"
                aria-label={`${f.label} provider`}
                disabled={!data.enabled}
                value={usesDefault ? '' : (p?.id ?? '')}
                onChange={(e) => {
                  const np = providerOf(e.target.value);
                  persist(f.id, e.target.value || null, np?.models[0] ?? null);
                }}
              >
                <option value="">Default ({defaultProvider?.label ?? 'Local Ollama'})</option>
                {data.providers.map((pr) => <option key={pr.id} value={pr.id}>{pr.label}</option>)}
              </BxSelect>
              <BxSelect
                className="bz-pill"
                aria-label={`${f.label} model`}
                disabled={!data.enabled || usesDefault}
                value={model}
                onChange={(e) => persist(f.id, p?.id ?? null, e.target.value || null)}
              >
                {!model && <option value="">Default</option>}
                {options.map((m) => <option key={m} value={m}>{m}</option>)}
              </BxSelect>
              <small style={{ color: 'var(--bx-peach-ink, #b45309)', minWidth: 104, visibility: external && data.enabled ? 'visible' : 'hidden' }}>Text goes to {p?.label}</small>
            </div>
          </div>
        );
      })}
    </div>
  );
}
