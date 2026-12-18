import { useAiSwitchAttribute } from '../../hooks/useAiEnabled';
import { useVectorStoreAttribute } from '../../hooks/useVectorStore';

/** Renders nothing: marks `<html data-ai="off">` while AI is switched off (feature flag `ai`), see useAiEnabled, and
 *  `<html data-vectors="off">` while search by meaning is off (#114), see useVectorStore. */
export default function AiSwitchSync() {
  useAiSwitchAttribute();
  useVectorStoreAttribute();
  return null;
}
