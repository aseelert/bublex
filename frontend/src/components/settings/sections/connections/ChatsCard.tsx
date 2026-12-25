import { useEffect, useState } from 'react';
import { MessagesSquare } from 'lucide-react';
import { deleteSlackToken, getChatConnections, setSlackToken } from '../../../../services/api';
import { useOptInFeature } from '../../../../hooks/useFeatureFlags';
import { getErrorMessage } from '../../../../utils/errorHandler';
import ChatCaptureDialog from '../../../connections/ChatCaptureDialog';
import { showToast } from '../../../common/Toast';
import ConnectionCard, { inputClass } from './ConnectionCard';
import MicrosoftSignIn from './MicrosoftSignIn';

export default function ChatsCard() {
  const on = useOptInFeature('chat_capture');
  const [slack, setSlack] = useState<boolean | null>(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => { if (on) getChatConnections().then((c) => setSlack(c.slack)).catch((e) => setError(getErrorMessage(e))); }, [on]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await fn(); } catch (e) { setError(getErrorMessage(e)); }
    setBusy(false);
  };

  return (
    <ConnectionCard id="sc-chat-capture" flag="chat_capture" title="Chats (Slack, Teams)" icon={<MessagesSquare className="w-4 h-4" />}
      text="Save a chat as a note: paste its text, or the link of a message. Pasting needs no sign-in and sends nothing.">
      <div className="flex flex-col gap-5">
        <button type="button" className="btn btn-primary self-start" onClick={() => setOpen(true)}>Save a chat…</button>
        <p className="text-sm text-apple-gray-700">The two sign-ins below are only for links. Bublex then reads that one thread and nothing else.</p>
        <section className="flex flex-col gap-2">
          <h4 className="text-sm font-semibold text-apple-gray-900">Slack</h4>
          {slack ? (
            <div className="flex items-center gap-3 text-sm text-apple-gray-800"><span>Connected to Slack.</span>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => act(async () => { await deleteSlackToken(); setSlack(false); })}>Remove token</button></div>
          ) : (
            <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void act(async () => { const r = await setSlackToken(token); setToken(''); setSlack(true); showToast(`Connected to ${r.workspace}`, 'success'); }); }}>
              <label className="text-sm text-apple-gray-800 flex-1 min-w-[220px]">User token of your own Slack app
                <input type="password" autoComplete="off" className={`${inputClass} mt-1`} value={token} placeholder="xoxp-…" onChange={(e) => setToken(e.target.value)} />
              </label>
              <button type="submit" className="btn btn-primary" disabled={busy || token.trim().length < 10}>Connect</button>
            </form>
          )}
          {error && <p className="text-sm text-error" role="alert">{error}</p>}
        </section>
        <section className="flex flex-col gap-2">
          <h4 className="text-sm font-semibold text-apple-gray-900">Microsoft Teams</h4>
          <MicrosoftSignIn feature="chat_capture" wideLabel="Also read threads in channels, not only chats" />
        </section>
      </div>
      {open && <ChatCaptureDialog onClose={() => setOpen(false)} />}
    </ConnectionCard>
  );
}
