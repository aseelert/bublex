import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, FileText, Printer, RefreshCw, Sparkles, X } from 'lucide-react';
import type { Account } from '../../types';
import { getAccountBrief, type AccountBrief as Brief, type BriefActivity } from '../../services/api/account-brief.api';
import AiBubbles from '../common/AiBubbles';
import AiStopButton from '../common/AiStopButton';
import { useCancelableRequest } from '../../hooks/useCancelableRequest';
import { isAiStopped } from '../../utils/ai/aiStop';
import AiModelPill from '../common/AiModelPill';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { ACCOUNT_NAME_CLASS, maskAccountText, useAccountMask } from '../../utils/account/accountMask';
import { briefToMarkdown } from '../../utils/accountBrief/briefMarkdown';

const money = (amount: number | null, currency: string) => (amount != null ? `${currency} ${Math.round(amount).toLocaleString('de-DE')}` : '');

function Activities({ rows, empty }: { rows: BriefActivity[]; empty: string }) {
  if (!rows.length) return <p className="abr-empty">{empty}</p>;
  return (
    <ul className="abr-list">
      {rows.slice(0, 8).map((a) => (
        <li key={a.id}>
          <span className={`abr-date ${a.overdue ? 'is-late' : ''}`}>{a.due ?? '–'}</span>
          <span>{a.title}{a.who.length > 0 && <span className="abr-mute"> · {a.who.join(', ')}</span>}</span>
        </li>
      ))}
      {rows.length > 8 && <li className="abr-mute">+{rows.length - 8} more</li>}
    </ul>
  );
}

function BriefBody({ brief, busy }: { brief: Brief; busy: boolean }) {
  const f = brief.facts;
  const t = brief.text;
  return (
    <div className="abr-body" aria-busy={busy}>
      {t ? (
        <div className="abr-situation"><h3><Sparkles className="w-3.5 h-3.5" aria-hidden="true" /> Situation</h3><p>{t.situation}</p></div>
      ) : (
        <div className="abr-situation is-error" role="alert"><h3>Situation</h3><p>{brief.error ?? 'The model did not write a summary.'} The facts below are complete.</p></div>
      )}
      <div className="abr-grid">
        <section className="abr-sec abr-sec-wide">
          <h4>Last notes</h4>
          {f.last_notes.length === 0 ? <p className="abr-empty">No notes yet.</p> : (
            <ul className="abr-list">
              {f.last_notes.map((n) => (
                <li key={n.id}><span className="abr-date">{n.date ?? '–'}</span><span><strong>{n.title}</strong>{n.excerpt && <span className="abr-mute"> · {n.excerpt}</span>}</span></li>
              ))}
            </ul>
          )}
        </section>
        <section className="abr-sec">
          <h4>We owe{f.activities.we_owe.length > 0 && <span className="abr-n">{f.activities.we_owe.length}</span>}</h4>
          <Activities rows={f.activities.we_owe} empty="Nothing open on our side." />
        </section>
        <section className="abr-sec">
          <h4>They owe{f.activities.they_owe.length > 0 && <span className="abr-n">{f.activities.they_owe.length}</span>}</h4>
          <Activities rows={f.activities.they_owe} empty="Nothing open on the customer's side." />
        </section>
        <section className="abr-sec">
          <h4>Pipeline{f.pipeline.stale.length > 0 && <span className="abr-n is-warn">{f.pipeline.stale.length} stale</span>}</h4>
          {f.pipeline.open.length === 0 ? <p className="abr-empty">No open opportunities.</p> : (
            <ul className="abr-list">
              {f.pipeline.open.slice(0, 8).map((o) => (
                <li key={o.id}>
                  <span className="abr-date">{o.stage}</span>
                  <span>{o.title} <span className="abr-mute">{money(o.amount, o.currency)}</span>
                    {o.stale && <span className="abr-tag" title={`Not checked for ${f.pipeline.stale_days} days`}>stale{o.last_checked ? ` · ${o.last_checked}` : ''}</span>}</span>
                </li>
              ))}
            </ul>
          )}
          {Object.keys(f.pipeline.open_total).length > 0 && (
            <p className="abr-mute abr-total">Open: {Object.entries(f.pipeline.open_total).map(([c, v]) => money(v, c)).join(' · ')}</p>
          )}
        </section>
        <section className="abr-sec">
          <h4>People</h4>
          {f.people.team.length + f.people.customers.length === 0 ? <p className="abr-empty">No team or contacts assigned.</p> : (
            <ul className="abr-list">
              {f.people.team.map((p) => <li key={`t${p.name}`}><span className="abr-date">Team</span><span>{p.name}{p.role && <span className="abr-mute"> · {p.role}</span>}</span></li>)}
              {f.people.customers.map((c) => <li key={`c${c.name}`}><span className="abr-date">Customer</span><span>{c.name}{c.title && <span className="abr-mute"> · {c.title}</span>}</span></li>)}
            </ul>
          )}
          {f.plays.length > 0 && <p className="abr-mute abr-total">Plays: {f.plays.map((p) => `${p.play}${p.raised ? '' : ' (not raised)'}`).join(' · ')}</p>}
        </section>
        {t && t.questions.length > 0 && (
          <section className="abr-sec abr-tile abr-q">
            <h4>Questions to ask</h4>
            <ol>{t.questions.map((q) => <li key={q}>{q}</li>)}</ol>
          </section>
        )}
        {t && t.risks.length > 0 && (
          <section className="abr-sec abr-tile abr-r">
            <h4>Watch-outs</h4>
            <ul>{t.risks.map((r) => <li key={r}>{r}</li>)}</ul>
          </section>
        )}
      </div>
    </div>
  );
}

/**
 * "Brief" button for the Intelligence band and the sheet it opens: a one-page meeting brief (facts from the data, text
 * from the model). Opening the sheet generates it once (the server keeps it for 30 minutes); Regenerate asks again.
 * Copy puts markdown on the clipboard, Print gives a clean A4 page (see account-brief.css).
 */
export default function AccountBrief({ account }: { account: Account }) {
  const [open, setOpen] = useState(false);
  const [brief, setBrief] = useState<Brief | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const masked = useAccountMask();
  const name = maskAccountText(account.name);

  const request = useCancelableRequest();
  const [stopped, setStopped] = useState(false); // stopped by the user: the sheet does not start again by itself

  const load = useCallback(async (refresh: boolean) => {
    setBusy(true);
    setFailed(null);
    setStopped(false);
    const signal = request.start();
    try {
      setBrief(await getAccountBrief(account.id, refresh, signal));
    } catch (e) {
      if (isAiStopped(e)) { if (!signal.aborted) setStopped(true); return; } // the brief shown before stays
      const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      setFailed(typeof detail === 'string' ? detail : 'The brief could not be created.');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }, [account.id, request]);
  const stop = () => { request.stop(); setStopped(true); setBusy(false); };

  useEffect(() => { setBrief(null); setFailed(null); setStopped(false); }, [account.id]);
  useEffect(() => { if (!open) setStopped(false); }, [open]);
  useEffect(() => { if (open && !brief && !busy && !failed && !stopped) void load(false); }, [open, brief, busy, failed, stopped, load]);

  // Picking another model in the pill writes the brief again with that model
  useEffect(() => {
    if (!open) return;
    const onModels = () => { void load(true); };
    window.addEventListener('feature-models-changed', onModels);
    return () => window.removeEventListener('feature-models-changed', onModels);
  }, [open, load]);

  const close = useCallback(() => { setOpen(false); btnRef.current?.focus(); }, []);
  useEscapeClose(close, open);

  const copy = async () => {
    if (!brief) return;
    try {
      await navigator.clipboard.writeText(briefToMarkdown(brief, name));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard blocked: nothing to do */ }
  };

  return (
    <>
      <button data-ai-control ref={btnRef} type="button" className="abr-open" onClick={() => setOpen(true)} title="One-page brief before you meet them" aria-haspopup="dialog">
        <FileText className="w-3.5 h-3.5" aria-hidden="true" /> Brief
      </button>
      {open && createPortal(
        <div className="abr-root" role="presentation" onClick={close}>
          <div className="abr-sheet" role="dialog" aria-modal="true" aria-label={`Brief: ${name}`} onClick={(e) => e.stopPropagation()}>
            <header className="abr-head">
              <h2>Brief: <span className={ACCOUNT_NAME_CLASS}>{masked ? name : account.name}</span></h2>
              <AiModelPill feature="account_brief" />
              <span className="abr-spacer" />
              {brief && <span className="abr-mute abr-stamp">{brief.cached ? 'saved ' : ''}{new Date(brief.generated_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</span>}
              <button type="button" className="abr-btn" onClick={() => void load(true)} disabled={busy} title="Write the brief again">
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" /> Regenerate
              </button>
              <button type="button" className="abr-btn" onClick={() => void copy()} disabled={!brief}>
                {copied ? <Check className="w-3.5 h-3.5" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />} {copied ? 'Copied' : 'Copy as text'}
              </button>
              <button type="button" className="abr-btn" onClick={() => window.print()} disabled={!brief}>
                <Printer className="w-3.5 h-3.5" aria-hidden="true" /> Print
              </button>
              <button type="button" className="abr-x" onClick={close} aria-label="Close"><X className="w-4 h-4" aria-hidden="true" /></button>
            </header>
            {failed && <p className="abr-fail" role="alert">{failed}</p>}
            {busy && !brief && <div className="abr-loading"><div className="ai-wait-stack"><AiBubbles variant="field" label="Writing the brief…" /><AiStopButton onStop={stop} /></div></div>}
            {stopped && !busy && !brief && (
              <p className="abr-stopped" role="status">Stopped. Nothing was written.{' '}
                <button type="button" className="abr-btn" onClick={() => void load(false)}>Write the brief</button>
              </p>
            )}
            {brief && (
              <>
                {busy && <div className="abr-loading is-slim"><div className="ai-wait-stack"><AiBubbles variant="field" label="Writing the brief again…" /><AiStopButton onStop={stop} /></div></div>}
                <BriefBody brief={brief} busy={busy} />
              </>
            )}
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
