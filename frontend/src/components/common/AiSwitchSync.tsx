import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAiSwitchAttribute } from '../../hooks/useAiEnabled';
import { useVectorStoreAttribute } from '../../hooks/useVectorStore';
import { installAiOffGuard } from '../../utils/ai/aiOffGuard';
import { aiSwitchesLink } from '../../utils/settings/aiSwitchesLink';

/** Renders nothing: marks `<html data-ai="off">` while AI is switched off (feature flag `ai`), see useAiEnabled, and
 *  `<html data-vectors="off">` while search by meaning is off (#114), see useVectorStore. While AI is off, a click on
 *  any greyed AI control opens the card "AI on or off" in Settings → AI instead of running it (aiOffGuard). */
export default function AiSwitchSync() {
  const aiOn = useAiSwitchAttribute();
  useVectorStoreAttribute();
  const navigate = useNavigate();
  useEffect(() => {
    if (aiOn) return undefined;
    return installAiOffGuard(() => navigate(aiSwitchesLink()));
  }, [aiOn, navigate]);
  return null;
}
