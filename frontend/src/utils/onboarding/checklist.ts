/** First-run checklist on Home: which steps are done, and whether the card shows. */
import { appStorage } from '../storage';
import { aiSwitchesLink } from '../settings/aiSwitchesLink';
export const ONBOARDING_KEY = 'bublex.onboarding';

export type StepId = 'account' | 'note' | 'ai' | 'example' | 'mcp';

export interface OnboardingState {
  dismissed: boolean;
  /** Steps the user ticked by hand (only MCP: Bublex cannot see whether a client connected). */
  manual: StepId[];
}

export interface ChecklistInput {
  accounts: number;
  notes: number;
  aiConnected: boolean | null; // null = not known yet
  aiModels: number;
  /** The default chat model, while Ollama does not have it. */
  aiMissingModel?: string | null;
  /** AI is switched off (feature flag `ai`): the step points to the switch instead of Ollama. */
  aiOff?: boolean;
  /** The installation is empty and an Example starter exists. */
  exampleAvailable: boolean;
  state: OnboardingState;
}

export interface ChecklistStep {
  id: StepId;
  title: string;
  hint: string;
  done: boolean;
  to: string;
  action: string;
  /** Can be ticked by hand. */
  manual?: boolean;
}

export const emptyState = (): OnboardingState => ({ dismissed: false, manual: [] });

export function readState(storage: Pick<Storage, 'getItem'> = appStorage): OnboardingState {
  try {
    const raw = storage.getItem(ONBOARDING_KEY);
    if (!raw) return emptyState();
    const p = JSON.parse(raw);
    return { dismissed: !!p.dismissed, manual: Array.isArray(p.manual) ? p.manual.filter((s: unknown) => typeof s === 'string') : [] };
  } catch {
    return emptyState();
  }
}

export function writeState(state: OnboardingState, storage: Pick<Storage, 'setItem'> = appStorage): void {
  try { storage.setItem(ONBOARDING_KEY, JSON.stringify(state)); } catch { /* private window: shows again, nothing lost */ }
}

export function buildChecklist(i: ChecklistInput): ChecklistStep[] {
  const steps: ChecklistStep[] = [
    { id: 'account', title: 'Add your first account', hint: 'A customer or project your notes belong to.', done: i.accounts > 0, to: '/settings?section=accounts', action: 'Add account' },
    { id: 'note', title: 'Write your first note', hint: 'A meeting, a call or an idea. Pick the account first.', done: i.notes > 0, to: '/?new=1', action: 'New note' },
    i.aiOff ? {
      id: 'ai', title: 'Connect the AI', hint: 'AI is switched off. Turn it on in Settings, AI, then connect Ollama.',
      done: false, to: aiSwitchesLink(), action: 'Turn AI on',
    } : {
      id: 'ai', title: 'Connect the AI',
      hint: i.aiConnected === false ? 'Ollama is not reachable. Start it or set its address in Settings.'
        : i.aiConnected && i.aiModels === 0 ? 'Ollama runs, but has no models yet. Pull one in Settings.'
        : i.aiConnected && i.aiMissingModel ? `Ollama runs, but the model “${i.aiMissingModel}” is not installed. Install it or choose another one in Settings.`
        : i.aiConnected ? 'Ollama is reachable and has the chat model. Summaries work.'
        : 'Bublex uses Ollama on this computer for summaries.',
      done: !!i.aiConnected && i.aiModels > 0 && !i.aiMissingModel, to: '/settings?section=ai', action: 'Open AI settings',
    },
  ];
  if (i.exampleAvailable) {
    steps.push({ id: 'example', title: 'Look around with Example data', hint: 'Fictional accounts and notes to try everything. Only for an empty installation.', done: false, to: '/home?starter=1', action: 'Load Example data' });
  }
  steps.push({ id: 'mcp', title: 'Connect an MCP client', hint: 'Let Claude or another assistant read and write your notes. Tick it when done.', done: i.state.manual.includes('mcp'), to: '/settings?section=mcp', action: 'Open MCP settings', manual: true });
  return steps;
}

export const progress = (steps: ChecklistStep[]) => ({ done: steps.filter((s) => s.done).length, total: steps.length });

/** Shows until dismissed or finished. An empty installation always shows it unless dismissed. */
export function shouldShowChecklist(steps: ChecklistStep[], state: OnboardingState): boolean {
  if (state.dismissed) return false;
  const p = progress(steps);
  return p.done < p.total;
}
