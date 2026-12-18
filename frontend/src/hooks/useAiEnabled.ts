import { useEffect } from 'react';
import { useFeatureFlags } from './useFeatureFlags';

/**
 * One switch for all AI (feature flag `ai`, Settings → Admin → Features, on by default).
 * While it is off the backend sends nothing to a model and answers AI calls with 503 `ai_off`;
 * the UI hides the AI Bubbler and greys out every other AI control; a click on one opens the switch in Settings → AI
 * (see `AiSwitchSync`, utils/ai/aiOffGuard.ts and the `html[data-ai="off"]` rules in globals.css).
 */
export const AI_FLAG = 'ai';

export function useAiEnabled(): boolean {
  const flags = useFeatureFlags();
  return flags(AI_FLAG);
}

/** The value of `<html data-ai>` for the switch: "on" or "off". Pure, for tests. */
export function aiAttribute(enabled: boolean): 'on' | 'off' {
  return enabled ? 'on' : 'off';
}

/** Keeps `<html data-ai="on|off">` in step with the switch, so CSS hides the Bubbler and greys every AI control at once. */
export function useAiSwitchAttribute(): boolean {
  const enabled = useAiEnabled();
  useEffect(() => {
    document.documentElement.dataset.ai = aiAttribute(enabled);
  }, [enabled]);
  return enabled;
}
