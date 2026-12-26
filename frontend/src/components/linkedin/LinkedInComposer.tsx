/**
 * LinkedInComposer
 * ================
 *
 * Centre column: the selected contact's card (status, profile, contact info, edit)
 * and the step flow 1 Prompt, 2 Templates, 3 Language, 4 Generate. The draft is an
 * editable assistant speech bubble with a live character count; "Log a message I
 * sent myself" is a second tab.
 */
import { useEffect, useRef, useState } from 'react';
import { useAiEnabled } from '../../hooks/useAiEnabled';
import {
  Sparkles, Copy, Check, Save, RefreshCw, Linkedin, ClipboardPaste, Pencil, Trash2, AlertTriangle,
  ChevronDown, Send, User,
} from 'lucide-react';
import type { LinkedInContact, LinkedInContactStatus } from '../../services/api/linkedin.api';
import type { OutreachPrompt, LinkedInOutreachTemplate } from '../../services/api/ai-settings.api';
import type { Note } from '../../types';
import AiBubbles from '../common/AiBubbles';
import AiStopButton from '../common/AiStopButton';
import { localDate } from '../../utils/localDate';
import { isDarkMode, pastelAvatar } from '../../utils/bubbleAvatar';
import NewsOpeners from './NewsOpeners';
import { CONNECTION_NOTE_LIMIT, fmtDate, followUpText, initials, normalizeUrl, type CharInfo } from './linkedinLogic';
import { STATUS_ORDER, STATUS_TONE } from './linkedinStatus';

export interface DraftMeta { prompt: string; templates: string[]; products: string[]; model?: string }

interface Props {
  accountId: number;
  contact: LinkedInContact | null;
  busy: boolean;
  onStatus: (c: LinkedInContact, s: LinkedInContactStatus) => void;
  onEdit: (c: LinkedInContact, patch: { name: string; title: string; linkedin_url: string; notes: string }) => Promise<boolean>;
  onDeleteContact: (c: LinkedInContact) => void;
  onOpenInfo: (c: LinkedInContact) => void;

  prompts: OutreachPrompt[];
  templates: LinkedInOutreachTemplate[];
  products: LinkedInOutreachTemplate[];
  promptId: string;
  onPrompt: (id: string) => void;
  templateIds: string[];
  onTemplate: (id: string) => void;
  productIds: string[];
  onProduct: (id: string) => void;
  onNoProduct: () => void;
  language: 'de' | 'en';
  onLanguage: (l: 'de' | 'en') => void;
  includeDetails: boolean;
  onIncludeDetails: (v: boolean) => void;
  notes: Note[];
  selectedNoteIds: number[];
  onToggleNote: (id: number) => void;
  onSelectNotes: (ids: number[]) => void;
  additionalContext: string;
  onAdditionalContext: (v: string) => void;
  contextOpen: boolean;
  onContextOpen: (open: boolean) => void;

  generating: boolean;
  onStopGenerate: () => void;
  onGenerate: () => void;
  modelPill?: React.ReactNode;
  message: string;
  onMessage: (m: string) => void;
  draftMeta: DraftMeta | null;
  chars: CharInfo;
  connectionNote: boolean;
  onToggleNoteMode: () => void;
  saving: boolean;
  alreadySaved: boolean;
  isFollowUp: boolean;
  onSaveDraft: () => void;
  /** `sentOn` (YYYY-MM-DD) only for an earlier day. */
  onLogManual: (text: string, sentOn?: string) => Promise<boolean>;
  copied: string | null;
  onCopy: (key: string, text: string) => void;
  error: string | null;
}

export default function LinkedInComposer(p: Props) {
  const [chosen, setTab] = useState<'ai' | 'log'>('ai');
  const aiOn = useAiEnabled();
  const tab = aiOn ? chosen : 'log'; // AI switched off: only logging a message by hand
  return (
    <main className="bx-lx-col bx-lx-composer">
      <ContactCard
        contact={p.contact}
        busy={p.busy}
        onStatus={p.onStatus}
        onEdit={p.onEdit}
        onDelete={p.onDeleteContact}
        onOpenInfo={p.onOpenInfo}
      />

      <div className="bx-lx-tabs" role="tablist">
        <button data-ai-control type="button" role="tab" aria-selected={tab === 'ai'} className={tab === 'ai' ? 'is-on' : ''} onClick={() => setTab('ai')}>
          <Sparkles className="w-3.5 h-3.5" /> Write with AI
        </button>
        <button type="button" role="tab" aria-selected={tab === 'log'} className={tab === 'log' ? 'is-on' : ''} onClick={() => setTab('log')}>
          <Send className="w-3.5 h-3.5" /> Log a message I sent myself
        </button>
      </div>

      {tab === 'ai' ? <AiFlow {...p} /> : <LogForm contact={p.contact} saving={p.saving} onLog={p.onLogManual} />}
      {p.error && (
        <div className="bx-lx-error" role="alert"><AlertTriangle className="w-4 h-4" /> {p.error}</div>
      )}
    </main>
  );
}

// ---------------------------------------------------------------- contact card

function ContactCard({ contact, busy, onStatus, onEdit, onDelete, onOpenInfo }: Pick<Props, 'contact' | 'busy' | 'onStatus' | 'onEdit' | 'onOpenInfo'> & { onDelete: (c: LinkedInContact) => void }) {
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState({ name: '', title: '', linkedin_url: '', notes: '' });

  useEffect(() => {
    setEditing(false);
    if (contact) setF({ name: contact.name, title: contact.title ?? '', linkedin_url: contact.linkedin_url ?? '', notes: contact.notes ?? '' });
  }, [contact?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!contact) {
    return (
      <section className="bx-lx-card2 bx-lx-pick">
        <span className="bx-lx-pick-ic"><User className="w-5 h-5" /></span>
        <div>
          <h2>Pick a contact</h2>
          <p>Choose someone from the list or add a new contact. You can also generate a message first and pick the recipient before saving it.</p>
        </div>
      </section>
    );
  }
  const st = STATUS_TONE[contact.status ?? 'todo'];
  const save = async () => { if (await onEdit(contact, f)) setEditing(false); };

  return (
    <section className="bx-lx-card2 bx-lx-who">
      <div className="bx-lx-who-top">
        <span className="bx-lx-av is-xl" style={pastelAvatar(contact.name, isDarkMode())}>{initials(contact.name)}</span>
        <div className="bx-lx-who-t">
          <h2>{contact.name}</h2>
          <p>{contact.title || 'No title yet'}</p>
          <span className="bx-lx-who-sub">
            <span className={`bx-lx-status is-${st.tone}`}>{st.label}</span>
            {contact.status && <small>since {fmtDate(contact.status_changed_at || contact.created_at)}</small>}
            {contact.follow_up && <span className={`bx-lx-due-why is-${contact.follow_up.reason}`}>{followUpText(contact.follow_up)}</span>}
          </span>
        </div>
        <div className="bx-lx-who-actions">
          {contact.linkedin_url && (
            <a className="bx-lx-btn is-li" href={normalizeUrl(contact.linkedin_url)} target="_blank" rel="noopener noreferrer">
              <Linkedin className="w-3.5 h-3.5" /> Profile
            </a>
          )}
          <button type="button" className="bx-lx-btn" onClick={() => onOpenInfo(contact)} title="Paste what you know about this person; the AI turns it into a TL;DR used for the message">
            <ClipboardPaste className="w-3.5 h-3.5" /> {contact.info ? 'Contact info' : 'Add info'}
          </button>
          <button type="button" className={`bx-lx-btn${editing ? ' is-on' : ''}`} onClick={() => setEditing(e => !e)} aria-expanded={editing}>
            <Pencil className="w-3.5 h-3.5" /> Edit
          </button>
        </div>
      </div>

      <div className="bx-lx-statusrow" role="group" aria-label="Status">
        <small>Status</small>
        {STATUS_ORDER.map(s => {
          const on = contact.status === s;
          const t = STATUS_TONE[s];
          return (
            <button key={s} type="button" disabled={busy} aria-pressed={on} onClick={() => onStatus(contact, s)}
              className={`bx-lx-status is-btn is-${t.tone}${on ? ' is-on' : ''}`} title={on ? `${t.label} (click to clear)` : `Mark as ${t.label.toLowerCase()}`}>
              {on && <Check className="w-3 h-3" />} {t.label}
            </button>
          );
        })}
      </div>

      {contact.info_tldr && (
        <div className="bx-lx-tldr">
          <Sparkles className="w-3.5 h-3.5" />
          <p><b>TL;DR</b> {contact.info_tldr}</p>
        </div>
      )}

      {editing && (
        <form className="bx-lx-edit" onSubmit={e => { e.preventDefault(); save(); }}>
          <label className="bx-lx-field"><span>Name</span><input value={f.name} onChange={e => setF(v => ({ ...v, name: e.target.value }))} /></label>
          <label className="bx-lx-field"><span>Title</span><input value={f.title} onChange={e => setF(v => ({ ...v, title: e.target.value }))} /></label>
          <label className="bx-lx-field is-wide"><span>LinkedIn profile</span><input value={f.linkedin_url} onChange={e => setF(v => ({ ...v, linkedin_url: e.target.value }))} placeholder="linkedin.com/in/…" /></label>
          <label className="bx-lx-field is-wide"><span>Notes (for example what they replied)</span><textarea rows={3} value={f.notes} onChange={e => setF(v => ({ ...v, notes: e.target.value }))} /></label>
          <div className="bx-lx-edit-f">
            <button type="button" className="bx-lx-btn is-danger" onClick={() => onDelete(contact)}><Trash2 className="w-3.5 h-3.5" /> Delete contact</button>
            <span className="grow" />
            <button type="button" className="bx-lx-btn" onClick={() => setEditing(false)}>Cancel</button>
            <button type="submit" className="bx-lx-btn is-acc" disabled={busy || !f.name.trim()}>Save</button>
          </div>
        </form>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- AI flow

function Step({ n, title, hint, children }: { n: number; title: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="bx-lx-step">
      <span className="bx-lx-step-n" aria-hidden>{n}</span>
      <div className="bx-lx-step-b">
        <div className="bx-lx-step-h"><h3>{title}</h3>{hint && <small>{hint}</small>}</div>
        {children}
      </div>
    </li>
  );
}

function AiFlow(p: Props) {
  const ctxOpen = p.contextOpen;
  const hasDraft = !!p.message.trim();

  return (
    <>
      <ol className="bx-lx-steps">
        <Step n={1} title="Prompt">
          {p.prompts.length === 0 ? (
            <p className="bx-lx-empty">No prompts yet. Add one in Settings, LinkedIn.</p>
          ) : (
            <div className="bx-lx-chips">
              {p.prompts.map(pr => (
                <button key={pr.id} type="button" className={`bx-lx-chip${pr.id === p.promptId ? ' is-on' : ''}`} aria-pressed={pr.id === p.promptId} onClick={() => p.onPrompt(pr.id)}>
                  {pr.name}
                </button>
              ))}
            </div>
          )}
        </Step>

        <Step n={2} title="Templates" hint={p.templateIds.length > 0 ? `${p.templateIds.length} selected` : 'optional, pick several'}>
          {p.templates.length === 0 ? (
            <p className="bx-lx-empty">No templates yet. Add some in Settings, LinkedIn.</p>
          ) : (
            <div className="bx-lx-chips">
              {p.templates.map(t => (
                <button key={t.id} type="button" title={t.content} className={`bx-lx-chip${p.templateIds.includes(t.id) ? ' is-on' : ''}`} aria-pressed={p.templateIds.includes(t.id)} onClick={() => p.onTemplate(t.id)}>
                  {p.templateIds.includes(t.id) && <Check className="w-3 h-3" />} {t.name}
                </button>
              ))}
            </div>
          )}
          <div className="bx-lx-sublabel">Product focus <small>{p.productIds.length === 0 ? 'no product is named' : `${p.productIds.length} selected`}</small></div>
          <div className="bx-lx-chips">
            <button type="button" className={`bx-lx-chip${p.productIds.length === 0 ? ' is-on' : ''}`} onClick={p.onNoProduct} title="Do not address a specific product">No product</button>
            {p.products.map(pr => (
              <button key={pr.id} type="button" title={pr.content} className={`bx-lx-chip${p.productIds.includes(pr.id) ? ' is-on' : ''}`} aria-pressed={p.productIds.includes(pr.id)} onClick={() => p.onProduct(pr.id)}>
                {p.productIds.includes(pr.id) && <Check className="w-3 h-3" />} {pr.name}
              </button>
            ))}
          </div>
        </Step>

        <Step n={3} title="Language">
          <div className="bx-lx-langrow">
            <div className="bx-lx-seg" role="group" aria-label="Language">
              {(['en', 'de'] as const).map(l => (
                <button key={l} type="button" aria-pressed={p.language === l} className={p.language === l ? 'is-on' : ''} onClick={() => p.onLanguage(l)}>
                  {l === 'en' ? 'EN' : 'DE'}
                </button>
              ))}
            </div>
            <button type="button" className="bx-lx-link" onClick={() => p.onContextOpen(!ctxOpen)} aria-expanded={ctxOpen}>
              Context and notes <ChevronDown className={`w-3.5 h-3.5${ctxOpen ? ' is-open' : ''}`} />
            </button>
          </div>
          {ctxOpen && (
            <div className="bx-lx-context">
              <label className="bx-lx-check">
                <input type="checkbox" checked={p.includeDetails} onChange={e => p.onIncludeDetails(e.target.checked)} />
                Account details (city, opportunities, known contacts)
              </label>
              <div className="bx-lx-sublabel">
                Notes <small>{p.selectedNoteIds.length} of {p.notes.length}</small>
                {p.notes.length > 0 && (
                  <span className="bx-lx-minilinks">
                    <button type="button" onClick={() => p.onSelectNotes(p.notes.map(n => n.id))}>All</button>
                    <button type="button" onClick={() => p.onSelectNotes([])}>None</button>
                  </span>
                )}
              </div>
              {p.notes.length === 0 ? <p className="bx-lx-empty">No notes for this account.</p> : (
                <div className="bx-lx-notes">
                  {p.notes.map(n => (
                    <label key={n.id} className="bx-lx-check">
                      <input type="checkbox" checked={p.selectedNoteIds.includes(n.id)} onChange={() => p.onToggleNote(n.id)} />
                      <span className="grow truncate">{n.title}</span>
                      <small>{fmtDate(n.created_at)}</small>
                    </label>
                  ))}
                </div>
              )}
              <small className="bx-lx-fine">Archived and sensitive notes are never sent to the AI.</small>
              <NewsOpeners accountId={p.accountId} text={p.additionalContext} onText={p.onAdditionalContext} />
              <label className="bx-lx-field">
                <span>Additional instructions</span>
                <textarea rows={2} value={p.additionalContext} onChange={e => p.onAdditionalContext(e.target.value)} placeholder="e.g. We met at the Nimbus Summit booth, mention the webinar next month" data-suggest />
              </label>
            </div>
          )}
        </Step>

        <Step n={4} title="Generate">
          <div className="bx-lx-genrow">
            <button data-ai-control type="button" className="bx-lx-gen" onClick={p.onGenerate} disabled={p.generating || !p.promptId}>
              {p.generating ? <AiBubbles variant="dots" /> : <Sparkles className="w-4 h-4" />}
              {p.generating ? 'Writing…' : hasDraft ? 'Generate again' : 'Generate message'}
            </button>
            {p.modelPill}
            <span className="bx-lx-kbd"><kbd>⌘</kbd><kbd>↵</kbd> to generate</span>
          </div>
        </Step>
      </ol>

      <Draft {...p} />
    </>
  );
}

// ---------------------------------------------------------------- draft bubble

function Draft(p: Props) {
  const hasDraft = !!p.message.trim();
  const meta = p.draftMeta;
  const canSave = hasDraft && !!p.contact && !p.saving && !p.generating && !p.alreadySaved;
  const ref = useRef<HTMLElement>(null);
  // Bring the draft into view when writing starts (the step cards push it below the fold).
  useEffect(() => {
    if (p.generating) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [p.generating]);
  const counter = p.chars.limit != null
    ? `${p.chars.count} / ${p.chars.limit}`
    : `${p.chars.count} characters`;

  return (
    <section className="bx-lx-draft" aria-label="Draft" ref={ref}>
      <span className="bx-lx-bot" aria-hidden><Sparkles className="w-4 h-4" /></span>
      <div className="bx-lx-draft-b">
        {p.generating ? (
          <div className="ai-wait-stack"><AiBubbles variant="field" label="Writing your message…" className="bx-lx-flow" /><AiStopButton onStop={p.onStopGenerate} title="Stop. The message shown before stays." /></div>
        ) : (
          <textarea
            className="bx-lx-bubble-ta"
            value={p.message}
            onChange={e => p.onMessage(e.target.value)}
            rows={hasDraft ? Math.min(14, Math.max(6, p.message.split('\n').length + 3)) : 4}
            placeholder="Your draft appears here. You can edit it before you copy it."
            aria-label="Draft message"
          />
        )}
        <div className="bx-lx-draft-meta">
          <button
            type="button"
            className={`bx-lx-count-pill${p.chars.over ? ' is-over' : ''}${p.chars.limit != null && !p.chars.over && p.chars.ratio > 0.9 ? ' is-near' : ''}`}
            onClick={p.onToggleNoteMode}
            title={p.connectionNote ? 'Connection note limit is on. Click to turn it off.' : `Click to check against the ${CONNECTION_NOTE_LIMIT} character limit of connection notes.`}
          >
            {counter}
          </button>
          {p.chars.over && <span className="bx-lx-over">{-1 * (p.chars.remaining ?? 0)} over the LinkedIn limit for connection notes</span>}
          {!p.chars.over && p.chars.limit != null && <span className="bx-lx-hint">{p.chars.remaining} left for a connection note</span>}
          {meta && (
            <span className="bx-lx-hint grow truncate">
              {meta.prompt}{meta.products.length > 0 ? ` · ${meta.products.join(', ')}` : ''}{meta.model ? ` · ${meta.model}` : ''}
            </span>
          )}
        </div>
        <div className="bx-lx-draft-actions">
          <button type="button" className="bx-lx-btn" disabled={!hasDraft} onClick={() => p.onCopy('draft', p.message)}>
            {p.copied === 'draft' ? <><Check className="w-3.5 h-3.5" /> Copied</> : <><Copy className="w-3.5 h-3.5" /> Copy</>}
          </button>
          <button type="button" className="bx-lx-btn" disabled={p.generating || !p.promptId} onClick={p.onGenerate}>
            <RefreshCw className="w-3.5 h-3.5" /> Regenerate
          </button>
          <span className="grow" />
          <button
            type="button"
            className="bx-lx-btn is-dark"
            disabled={!canSave}
            onClick={p.onSaveDraft}
            title={!p.contact ? 'Pick a contact to save this message' : p.alreadySaved ? 'Already saved' : 'Save as sent and link it to the contact'}
          >
            {p.saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : p.alreadySaved ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
            {p.alreadySaved ? 'Saved' : p.isFollowUp ? 'Save as sent follow-up' : 'Save as sent'}
          </button>
        </div>
        {hasDraft && !p.contact && <small className="bx-lx-fine">Pick a contact on the left to save this message.</small>}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- log tab

function LogForm({ contact, saving, onLog }: { contact: LinkedInContact | null; saving: boolean; onLog: (text: string, sentOn?: string) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const today = localDate();
  const [sentOn, setSentOn] = useState(today);
  const submit = async () => {
    if (await onLog(text, sentOn && sentOn < today ? sentOn : undefined)) { setText(''); setSentOn(today); }
  };
  return (
    <section className="bx-lx-card2 bx-lx-log">
      <h3>Log a message I sent myself</h3>
      <p>Paste or write a message you already sent on LinkedIn. It is saved to the history of {contact ? contact.name : 'the selected contact'} and no AI is involved.</p>
      <textarea
        className="bx-lx-bubble-ta is-out"
        rows={7}
        value={text}
        onChange={e => setText(e.target.value)}
        placeholder="Paste the message here"
        aria-label="Message you sent"
      />
      <div className="bx-lx-draft-actions">
        <label className="bx-lx-senton">Sent on <input type="date" value={sentOn} max={today} onChange={e => setSentOn(e.target.value)} /></label>
        <small className="bx-lx-hint">{text.length} characters</small>
        <span className="grow" />
        <button type="button" className="bx-lx-btn is-dark" disabled={!contact || !text.trim() || saving} onClick={submit}
          title={contact ? 'Save to the history' : 'Pick a contact first'}>
          {saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Log message
        </button>
      </div>
      {!contact && <small className="bx-lx-fine">Pick a contact on the left first.</small>}
    </section>
  );
}
