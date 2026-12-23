import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Circle, X } from 'lucide-react';
import { checkOllamaStatus } from '../../../services/api/ai-settings.api';
import { getStarters } from '../../../services/api/starter.api';
import { useAiEnabled } from '../../../hooks/useAiEnabled';
import {
  buildChecklist, emptyState, progress, readState, shouldShowChecklist, writeState, type OnboardingState, type StepId,
} from '../../../utils/onboarding/checklist';

interface Props {
  accounts: number;
  notes: number;
  /** Asks for the account, then opens the editor. */
  onNewNote: () => void;
}

/**
 * First-run checklist on Home: add an account and a note, connect the AI, look at the Example data,
 * connect an MCP client. Shows until it is finished or dismissed (remembered in this browser/app window).
 */
export default function FirstRunChecklist({ accounts, notes, onNewNote }: Props) {
  const [state, setState] = useState<OnboardingState>(() => readState());
  const [ai, setAi] = useState<{ connected: boolean | null; models: number; missing?: string | null }>({ connected: null, models: 0 });
  const [example, setExample] = useState(false);
  const aiOn = useAiEnabled(); // AI switched off: Ollama is not asked, the step leads to the switch

  useEffect(() => {
    let alive = true;
    if (aiOn) checkOllamaStatus(4000).then((s) => alive && setAi({ connected: !!s.connected, models: s.available_models?.length ?? 0, missing: s.missing_model })).catch(() => alive && setAi({ connected: false, models: 0 }));
    getStarters().then((l) => alive && setExample(l.is_empty && l.restore_enabled && l.templates.some((t) => t.id === 'example'))).catch(() => undefined);
    return () => { alive = false; };
  }, [aiOn]);

  const steps = useMemo(
    () => buildChecklist({ accounts, notes, aiConnected: ai.connected, aiModels: ai.models, aiMissingModel: ai.missing, aiOff: !aiOn, exampleAvailable: example, state }),
    [accounts, notes, ai, aiOn, example, state],
  );
  if (!shouldShowChecklist(steps, state)) return null;

  const save = (next: OnboardingState) => { setState(next); writeState(next); };
  const toggleManual = (id: StepId) =>
    save({ ...state, manual: state.manual.includes(id) ? state.manual.filter((s) => s !== id) : [...state.manual, id] });
  const p = progress(steps);

  return (
    <section className="bx-card bx-firstrun" aria-label="Getting started">
      <div className="bx-card-h">
        <h3>Getting started</h3>
        <span className="bx-count">{p.done} of {p.total}</span>
        <button type="button" className="bx-firstrun-x" aria-label="Dismiss getting started" title="Hide this card. It does not come back." onClick={() => save({ ...(state ?? emptyState()), dismissed: true })}>
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="bx-firstrun-bar" role="progressbar" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done}><i style={{ width: `${(p.done / p.total) * 100}%` }} /></div>
      <ol className="bx-firstrun-list">
        {steps.map((s) => (
          <li key={s.id} className={s.done ? 'is-done' : ''}>
            {s.manual ? (
              <button type="button" className="bx-firstrun-tick" role="checkbox" aria-checked={s.done} aria-label={`${s.title}: mark as ${s.done ? 'not done' : 'done'}`} onClick={() => toggleManual(s.id)}>
                {s.done ? <Check className="w-4 h-4" /> : <Circle className="w-4 h-4" />}
              </button>
            ) : (
              <span className="bx-firstrun-tick" aria-hidden="true">{s.done ? <Check className="w-4 h-4" /> : <Circle className="w-4 h-4" />}</span>
            )}
            <span className="tx"><b>{s.title}</b><small>{s.hint}</small></span>
            {s.id === 'note' && !s.done && accounts > 0 ? (
              <button type="button" className="bx-pill bx-pill-ghost" onClick={onNewNote}>{s.action}</button>
            ) : !s.done || s.manual ? <Link to={s.to} className="bx-pill bx-pill-ghost">{s.action}</Link> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
