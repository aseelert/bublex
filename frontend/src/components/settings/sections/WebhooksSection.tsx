/**
 * Webhooks Settings Section
 * =========================
 *
 * Outgoing webhooks: Bublex calls a URL when a note is created, an activity is completed or an
 * opportunity changes stage. The signing secret is shown once (create and rotate). A webhook to an
 * address on the internet is marked with a warning; "Send test" fires one test event now.
 */
import { useCallback, useEffect, useState } from 'react';
import { Plus, Send, Trash2, KeyRound, TriangleAlert } from 'lucide-react';
import { SectionHeader } from './SectionHeader';
import {
  createWebhook, deleteWebhook, describeDelivery, listWebhooks, rotateWebhookSecret, testWebhook, updateWebhook,
} from '../../../services/api';
import type { WebhookList } from '../../../services/api';
import { useUnsavedInput } from '../../../hooks/useUnsavedInput';

interface Props {
  onMessage: (message: { type: 'success' | 'error'; text: string }) => void;
}

const card = 'bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5';
const input = 'w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 bg-surface';
const primary = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
const secondary = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-apple-gray-100 text-apple-gray-800 text-sm font-medium hover:bg-apple-gray-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

const errorText = (error: unknown, fallback: string) => {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : fallback;
};

export function WebhooksSection({ onMessage }: Props) {
  const [data, setData] = useState<WebhookList | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  useUnsavedInput(!!(name.trim() || url.trim()));
  const [events, setEvents] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const loaded = await listWebhooks();
      setData(loaded);
      setEvents((current) => (current.length ? current : loaded.events.map((e) => e.key)));
    } catch (error) {
      onMessage({ type: 'error', text: errorText(error, 'Failed to load the webhooks.') });
    }
  }, [onMessage]);

  useEffect(() => { load(); }, [load]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try { await fn(); } catch (error) { onMessage({ type: 'error', text: errorText(error, 'That did not work.') }); } finally { setBusy(null); }
  };

  const add = () => run('add', async () => {
    const made = await createWebhook({ name: name.trim(), url: url.trim(), events });
    setSecret({ name: made.webhook.name, value: made.secret });
    setName(''); setUrl('');
    await load();
  });

  const toggleEvent = (key: string) => setEvents((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]));

  return (
    <div className="space-y-5">
      <SectionHeader title="Webhooks" description="Call a URL when a note is created, an activity is completed or an opportunity changes stage." />

      {data && !data.enabled && (
        <div className={`${card} text-sm text-apple-gray-700`}>
          Webhooks are switched off. Turn on <strong>Outgoing webhooks</strong> in Settings → Admin &amp; features. Nothing is sent while it is off.
        </div>
      )}

      {secret && (
        <div className={`${card} border-apple-blue-500`} role="status">
          <p className="text-sm font-medium text-apple-gray-900">Signing secret for “{secret.name}”</p>
          <code className="block mt-2 p-2 rounded bg-apple-gray-100 text-xs break-all select-all">{secret.value}</code>
          <p className="mt-2 text-xs text-apple-gray-600">Copy it now: it is not shown again. Every call carries <code>X-Bublex-Signature: sha256=…</code>, the HMAC-SHA256 of <code>timestamp.body</code>.</p>
          <button type="button" className={`${secondary} mt-2`} onClick={() => setSecret(null)}>Done</button>
        </div>
      )}

      {data?.enabled && (
        <>
          <div className={card}>
            <h3 id="sc-new-webhook" className="text-sm font-semibold text-apple-gray-900 mb-3">New webhook</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <input className={input} placeholder="Name" aria-label="Webhook name" value={name} onChange={(e) => setName(e.target.value)} />
              <input className={input} placeholder="https://… or http://localhost:9000/hook" aria-label="Webhook URL" value={url} onChange={(e) => setUrl(e.target.value)} />
            </div>
            <div className="flex flex-wrap gap-4 mt-3">
              {data.events.map((e) => (
                <label key={e.key} className="inline-flex items-center gap-2 text-sm text-apple-gray-800">
                  <input type="checkbox" checked={events.includes(e.key)} onChange={() => toggleEvent(e.key)} />
                  {e.label}
                </label>
              ))}
            </div>
            <div className="mt-4">
              <button type="button" className={primary} disabled={!name.trim() || !url.trim() || !events.length || busy === 'add'} onClick={add}>
                <Plus className="w-4 h-4" /> Add webhook
              </button>
            </div>
          </div>

          {data.webhooks.length === 0 && <p className="text-sm text-apple-gray-600">No webhooks yet.</p>}
          {data.webhooks.map((h) => (
            <div key={h.id} className={card}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-apple-gray-900">{h.name}</p>
                  <p className="text-xs text-apple-gray-600 break-all">{h.url}</p>
                  <p className="text-xs text-apple-gray-600 mt-1">{h.events.join(', ')}</p>
                  <p className={`text-xs mt-1 ${h.last_delivery && !h.last_delivery.ok ? 'text-red-600' : 'text-apple-gray-600'}`}>{describeDelivery(h.last_delivery)}</p>
                </div>
                <label className="inline-flex items-center gap-2 text-sm flex-shrink-0">
                  <input type="checkbox" checked={h.enabled} onChange={() => run(`on-${h.id}`, async () => { await updateWebhook(h.id, { enabled: !h.enabled }); await load(); })} />
                  On
                </label>
              </div>
              {h.warning && (
                <p className="mt-3 flex items-start gap-2 text-xs text-amber-700"><TriangleAlert className="w-4 h-4 flex-shrink-0" /> {h.warning}</p>
              )}
              <div className="flex flex-wrap gap-2 mt-3">
                <button type="button" className={secondary} disabled={busy === `t-${h.id}`}
                  onClick={() => run(`t-${h.id}`, async () => {
                    const d = await testWebhook(h.id);
                    onMessage({ type: d.ok ? 'success' : 'error', text: describeDelivery(d) });
                    await load();
                  })}>
                  <Send className="w-4 h-4" /> Send test
                </button>
                <button type="button" className={secondary}
                  onClick={() => run(`r-${h.id}`, async () => { const r = await rotateWebhookSecret(h.id); setSecret({ name: h.name, value: r.secret }); })}>
                  <KeyRound className="w-4 h-4" /> New secret
                </button>
                <button type="button" className={secondary}
                  onClick={() => { if (window.confirm(`Delete the webhook “${h.name}”?`)) run(`d-${h.id}`, async () => { await deleteWebhook(h.id); await load(); }); }}>
                  <Trash2 className="w-4 h-4" /> Delete
                </button>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
