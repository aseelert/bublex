import { useAiSwitchAttribute } from '../../hooks/useAiEnabled';

/** Renders nothing: marks `<html data-ai="off">` while AI is switched off (feature flag `ai`), see useAiEnabled. */
export default function AiSwitchSync() {
  useAiSwitchAttribute();
  return null;
}
