import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';
import { useFeatureModel } from '../../hooks/useFeatureModel';
import { getFeatureModels, saveFeatureModels } from '../../services/api/ai-settings.api';
import type { FeatureModelRoutes, FeatureModelsResponse } from '../../services/api/ai-settings.api';
import { setFeatureFlag } from '../../services/api/admin.api';
import { FLOATING_LAYER } from '../../utils/floatingLayer';

const FLAG = 'ai_external_features';
const POP_WIDTH = 320;

/**
 * Which provider and model an AI feature uses, e.g. "Claude · sonnet", as a button. A click opens a small popover
 * (Bubble style) to choose another provider and model for this feature, or, while external models are switched off,
 * to switch them on. The choice is the same as Settings → AI → Models per feature.
 */
export default function AiModelPill({ feature, className = '' }: { feature: string; className?: string }) {
  const { provider, model, external, ready } = useFeatureModel(feature);
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => { setOpen(false); btnRef.current?.focus(); }, []);
  if (!ready && !model) return null;
  const text = model ? `${provider} · ${model}` : provider;
  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`ai-model-pill ${className}`}
        data-external={external ? 'true' : 'false'}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={(external ? `Text is sent to ${provider}` : 'Runs on the local model') + '. Click to choose the model.'}
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
        style={{
          // `font` first: the shorthand would otherwise reset the size below to the parent's size
          font: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, lineHeight: 1.2, padding: '3px 8px',
          borderRadius: 999, whiteSpace: 'nowrap', fontWeight: 500, border: 0, cursor: 'pointer',
          maxWidth: 170, overflow: 'hidden', textOverflow: 'ellipsis', flex: 'none',
          background: external ? 'color-mix(in srgb, var(--bx-acc, #6c5ce7) 14%, transparent)' : 'color-mix(in srgb, currentColor 8%, transparent)',
          color: 'inherit', opacity: 0.85,
        }}
      >
        {external && <span aria-hidden="true" data-testid="ai-model-dot" style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--bx-acc, #6c5ce7)' }} />}
        {text}
      </button>
      {open && <ModelPopover feature={feature} anchor={btnRef} onClose={close} />}
    </>
  );
}

function ModelPopover({ feature, anchor, onClose }: { feature: string; anchor: React.RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const [data, setData] = useState<FeatureModelsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // Opens below the pill, or above it when there is more room there; never taller than the window allows.
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; maxHeight: number }>({ top: 0, left: 0, maxHeight: 400 });
  const popRef = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    getFeatureModels().then((r) => { setData(r); setError(null); }).catch(() => setError('Could not load the models.'));
  }, []);
  useEffect(() => { load(); }, [load]);

  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - POP_WIDTH - 8));
      const below = window.innerHeight - r.bottom - 16;
      const above = r.top - 16;
      if (below >= 320 || below >= above) setPos({ top: r.bottom + 8, left, maxHeight: Math.max(160, below) });
      else setPos({ bottom: window.innerHeight - r.top + 8, left, maxHeight: Math.max(160, above) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [anchor]);

  useEffect(() => {
    popRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!popRef.current?.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [anchor, onClose]);

  const current = data?.features.find((f) => f.id === feature);
  const label = current?.label ?? feature;
  const currentProvider = current?.provider_id ?? 'ollama';

  const choose = async (providerId: string, modelName: string | null) => {
    if (!data || busy) return;
    const routes: FeatureModelRoutes = {};
    for (const f of data.features) routes[f.id] = { provider_id: f.provider_id, model: f.model };
    routes[feature] = { provider_id: providerId === 'ollama' ? null : providerId, model: modelName };
    setBusy(true);
    try {
      setData(await saveFeatureModels(routes));
      window.dispatchEvent(new CustomEvent('feature-models-changed'));
      setError(null);
    } catch {
      setError('Could not save the choice.');
    } finally {
      setBusy(false);
    }
  };

  const turnOn = async () => {
    setBusy(true);
    try {
      await setFeatureFlag(FLAG, true);
      window.dispatchEvent(new CustomEvent('feature-flags-changed'));
      window.dispatchEvent(new CustomEvent('feature-models-changed'));
      setConfirming(false);
      load();
    } catch {
      setError('Could not turn on external models.');
    } finally {
      setBusy(false);
    }
  };

  const chip = (selected: boolean): React.CSSProperties => ({
    display: 'inline-flex', alignItems: 'center', gap: 4, height: 26, padding: '0 10px', borderRadius: 13, border: 0, cursor: 'pointer',
    font: '500 12px inherit', fontFamily: 'inherit', color: selected ? '#fff' : 'inherit',
    background: selected ? 'var(--bx-acc, #6c5ce7)' : 'var(--bx-soft, rgba(127,127,127,.14))',
  });
  const pill: React.CSSProperties = { ...chip(false), height: 28, padding: '0 12px', fontWeight: 600 };

  return createPortal(
    <div
      ref={popRef}
      {...FLOATING_LAYER}
      role="dialog"
      aria-label={`Model for ${label}`}
      tabIndex={-1}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed', top: pos.top, bottom: pos.bottom, left: pos.left, maxHeight: pos.maxHeight, overflowY: 'auto', width: POP_WIDTH, zIndex: 1300, borderRadius: 16, padding: '14px 16px',
        background: 'var(--bx-card, var(--surface, #fff))', color: 'var(--bx-ink, inherit)', outline: 'none',
        boxShadow: '0 0 0 1px var(--bx-line, rgba(127,127,127,.25)), 0 20px 60px rgba(23,22,42,.2)',
        display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13, textAlign: 'left', whiteSpace: 'normal',
      }}
    >
      <div style={{ fontWeight: 700, fontSize: 14 }}>Model for {label}</div>
      {error && <div role="alert" style={{ color: 'var(--text-danger, #c0392b)', fontSize: 12 }}>{error}</div>}
      {!data && !error && <div style={{ opacity: 0.7 }}>Loading…</div>}
      {data && !data.enabled && (
        <>
          <div>Only the local model is used right now.</div>
          {confirming ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div>The note text will be sent to the chosen provider. Turn on?</div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" style={{ ...pill, background: 'var(--bx-acc, #6c5ce7)', color: '#fff' }} disabled={busy} onClick={() => void turnOn()}>Yes</button>
                <button type="button" style={pill} onClick={() => setConfirming(false)}>Cancel</button>
              </div>
            </div>
          ) : (
            <div><button type="button" style={pill} onClick={() => setConfirming(true)}>Turn on external models</button></div>
          )}
        </>
      )}
      {data && data.enabled && data.providers.map((p) => {
        // Embedding models cannot answer text, so they are not offered here
        const options: (string | null)[] = [null, ...p.models.filter((m) => !/embed/i.test(m))];
        return (
          <div key={p.id} role="group" aria-label={p.label} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ fontWeight: 700, fontSize: 12, opacity: 0.75 }}>{p.label}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {options.map((m) => {
                const selected = currentProvider === p.id && (current?.model ?? null) === m;
                return (
                  <button key={m ?? '__default'} type="button" role="radio" aria-checked={selected} disabled={busy} style={chip(selected)}
                    onClick={() => void choose(p.id, m)}>
                    {selected && <Check size={12} aria-hidden="true" />}{m ?? 'Default'}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      <a href="/settings?section=ai" style={{ fontSize: 12, fontWeight: 600, color: 'var(--bx-acc, #6c5ce7)' }}>All AI models</a>
    </div>,
    document.body,
  );
}
