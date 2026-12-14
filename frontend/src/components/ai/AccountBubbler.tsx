/**
 * AccountBubbler
 * ==============
 * The chat of one account (opened with the Chat button of the notes panel). With the Bubbler feature on, it
 * is the same agent as "My AI Bubbler" (tools, steps, confirmation, history, model
 * menu, copy buttons) but limited to this one account: the backend pins every tool call to it.
 * With the feature off, the older note-search chat (AIChat) stays.
 */
import { useEffect, useState } from 'react';
import { getAccount } from '../../services/api/accounts.api';
import { getAgentStatus } from '../../services/api/agent.api';
import AgentChat from './AgentChat';
import AIChat from './AIChat';

export default function AccountBubbler({ accountId, onClose }: { accountId: number; onClose?: () => void }) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [name, setName] = useState('');
  useEffect(() => {
    let alive = true;
    getAgentStatus().then((s) => { if (alive) setEnabled(!!s.enabled); }).catch(() => { if (alive) setEnabled(false); });
    getAccount(accountId).then((a) => { if (alive) setName(a.name); }).catch(() => undefined);
    return () => { alive = false; };
  }, [accountId]);
  if (enabled === null) return null;
  if (enabled) return <AgentChat accountId={accountId} accountName={name} onClose={onClose} />;
  return <AIChat accountId={accountId} onClose={onClose} />;
}
