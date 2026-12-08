import { useAiActivity } from './useAiActivity';
import { summarizeAiStatus, type AiStatusSummary } from '../utils/health/aiStatus';

/** Is Ollama reachable? Shares the single AI activity poller (3 s while busy, 30 s idle, paused while the tab is hidden). */
export function useAiStatus(): AiStatusSummary {
  return summarizeAiStatus(useAiActivity());
}
