/**
 * LinkedInContactsRail
 * ====================
 *
 * Right-hand rail of the LinkedIn Outreach tab (same look as the note
 * Insights rail). Tracks everyone contacted on LinkedIn for the selected
 * account and their status (sent → accepted / responded / ghosted). A contact
 * has no status until its first outreach is saved. Each contact lists the
 * outreach messages that were sent to them.
 *
 * "Add info" on a contact opens a dialog to paste anything about the person
 * (profile, posts, CV, …); on save the AI summarizes it into a TL;DR that is
 * shown on the contact and used when generating its outreaches.
 *
 * Collapse state persists in localStorage (key: "linkedinContactsRail").
 */
import { useMemo, useState } from 'react';
import { isBubbleLayout, isDarkMode, pastelAvatar } from '../../utils/bubbleAvatar';
import {
  ChevronLeft, ChevronRight, ChevronDown, Linkedin, Plus, X, Send,
  UserRoundCheck, MessageCircleReply, Ghost, ExternalLink, Reply, Copy, Check, Contact,
  ClipboardPaste, Sparkles,
} from 'lucide-react';
import type { CustomerWithAccounts } from '../../types';
import {
  createLinkedInContact, updateLinkedInContact, deleteLinkedInContact,
  type LinkedInContact, type LinkedInContactStatus,
} from '../../services/api/linkedin.api';
import ModalDialog from '../common/ModalDialog';
import ContactInfoModal from './ContactInfoModal';
import { appStorage } from '../../utils/storage';

export const CONTACT_STATUS_META: Record<LinkedInContactStatus, { label: string; cls: string; activeCls: string; Icon: typeof Send }> = {
  sent: { label: 'Sent', cls: 'bg-blue-100 text-blue-700', activeCls: 'bg-blue-600 text-white', Icon: Send },
  accepted: { label: 'Accepted', cls: 'bg-green-100 text-green-700', activeCls: 'bg-green-600 text-white', Icon: UserRoundCheck },
  responded: { label: 'Responded', cls: 'bg-purple-100 text-purple-700', activeCls: 'bg-purple-600 text-white', Icon: MessageCircleReply },
  ghosted: { label: 'Ghosted', cls: 'bg-apple-gray-200 text-apple-gray-600', activeCls: 'bg-apple-gray-600 text-white', Icon: Ghost },
};

const STATUSES = Object.keys(CONTACT_STATUS_META) as LinkedInContactStatus[];

const LS_KEY = 'linkedinContactsRail';

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('');
}

// Backend timestamps are naive UTC.
function fmtDate(value?: string): string {
  if (!value) return '';
  const hasTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value);
  const dt = new Date(hasTz ? value : `${value.replace(' ', 'T')}Z`);
  if (isNaN(dt.getTime())) return value;
  return dt.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

function normalizeUrl(url: string): string {
  const u = url.trim();
  if (!u) return '';
  return /^https?:\/\//i.test(u) ? u : `https://${u}`;
}

interface LinkedInContactsRailProps {
  accountId: number;
  contacts: LinkedInContact[];
  /** Customer contacts of the account — quick-pick when adding. */
  accountCustomers: CustomerWithAccounts[];
  onContactsChange: () => void;
  /** Use this contact as recipient in the generator (first outreach or follow-up). */
  onFollowUp: (contact: LinkedInContact) => void;
}

function LinkedInContactsRail({
  accountId, contacts, accountCustomers, onContactsChange, onFollowUp,
}: LinkedInContactsRailProps) {
  const [collapsed, setCollapsed] = useState<boolean>(() => appStorage.getItem(LS_KEY) === 'collapsed');
  const [statusFilter, setStatusFilter] = useState<LinkedInContactStatus | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ name: '', title: '', linkedin_url: '', customer_id: null as number | null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<LinkedInContact | null>(null);
  const [notesDraft, setNotesDraft] = useState<Record<number, string>>({});
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [infoContact, setInfoContact] = useState<LinkedInContact | null>(null);

  const setCollapsedPersist = (v: boolean) => {
    setCollapsed(v);
    appStorage.setItem(LS_KEY, v ? 'collapsed' : 'open');
  };

  const counts = useMemo(() => {
    const c: Record<LinkedInContactStatus, number> = { sent: 0, accepted: 0, responded: 0, ghosted: 0 };
    for (const ct of contacts) if (ct.status) c[ct.status] += 1;
    return c;
  }, [contacts]);
  const contactedCount = STATUSES.reduce((sum, s) => sum + counts[s], 0);
  const notContactedCount = contacts.length - contactedCount;

  const visible = statusFilter ? contacts.filter(c => c.status === statusFilter) : contacts;

  // Customers not yet tracked as LinkedIn contacts.
  const customerCandidates = useMemo(() => {
    const tracked = new Set(contacts.map(c => c.customer_id).filter(Boolean));
    const q = draft.name.trim().toLowerCase();
    return accountCustomers
      .filter(c => !tracked.has(c.id))
      .filter(c => !q || c.name.toLowerCase().includes(q))
      .slice(0, 6);
  }, [accountCustomers, contacts, draft.name]);

  const run = async (fn: () => Promise<unknown>, failMsg: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onContactsChange();
    } catch (err) {
      console.error(failMsg, err);
      setError(failMsg);
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = () => {
    if (!draft.name.trim()) return;
    run(async () => {
      await createLinkedInContact({
        account_id: accountId,
        name: draft.name.trim(),
        title: draft.title.trim() || null,
        linkedin_url: normalizeUrl(draft.linkedin_url) || null,
        customer_id: draft.customer_id,
      });
      setDraft({ name: '', title: '', linkedin_url: '', customer_id: null });
      setAdding(false);
    }, 'Failed to add contact');
  };

  // Clicking the active status clears it again.
  const handleStatus = (contact: LinkedInContact, status: LinkedInContactStatus) => {
    const next = contact.status === status ? null : status;
    run(() => updateLinkedInContact(contact.id, { status: next }), 'Failed to update status');
  };

  const handleSaveNotes = (contact: LinkedInContact) => {
    const value = notesDraft[contact.id];
    if (value === undefined || value === (contact.notes ?? '')) return;
    run(() => updateLinkedInContact(contact.id, { notes: value || null }), 'Failed to save notes');
  };

  const handleSaveUrl = (contact: LinkedInContact, url: string) => {
    const next = normalizeUrl(url);
    if (next === (contact.linkedin_url ?? '')) return;
    run(() => updateLinkedInContact(contact.id, { linkedin_url: next || null }), 'Failed to save LinkedIn URL');
  };

  const handleDelete = () => {
    if (!pendingDelete) return;
    const id = pendingDelete.id;
    setPendingDelete(null);
    run(() => deleteLinkedInContact(id), 'Failed to delete contact');
  };

  const toggleExpanded = (id: number) =>
    setExpanded(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const copyMessage = async (id: number, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(cur => (cur === id ? null : cur)), 1500);
    } catch { /* clipboard unavailable */ }
  };

  // ---- collapsed strip ----
  if (collapsed) {
    return (
      <div className="bx-li-rail w-12 flex-shrink-0 border-l border-apple-gray-200 bg-apple-gray-50 flex flex-col items-center">
        <button
          onClick={() => setCollapsedPersist(false)}
          aria-label="Expand LinkedIn contacts"
          title="Expand LinkedIn contacts"
          className="w-12 h-11 flex items-center justify-center text-apple-gray-500 hover:text-apple-gray-800 border-b border-apple-gray-200"
        >
          <ChevronLeft className="w-[18px] h-[18px]" />
        </button>
        <div className="flex flex-col items-center gap-1.5 pt-2.5">
          {STATUSES.map(s => {
            const { Icon, label } = CONTACT_STATUS_META[s];
            return (
              <button
                key={s}
                onClick={() => { setStatusFilter(s); setCollapsedPersist(false); }}
                title={label}
                className="relative w-9 h-9 rounded-lg flex items-center justify-center text-apple-gray-500 hover:bg-apple-gray-200 hover:text-apple-gray-800 transition-colors"
              >
                <Icon className="w-[18px] h-[18px]" />
                {counts[s] > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full bg-apple-blue-600 text-white text-[9px] font-bold flex items-center justify-center">
                    {counts[s]}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="bx-li-rail w-80 flex-shrink-0 h-full border-l border-apple-gray-200 bg-apple-gray-50 flex flex-col overflow-hidden">
      {/* rail header */}
      <div className="h-11 flex-shrink-0 flex items-center justify-between pl-3.5 pr-2 border-b border-apple-gray-200">
        <span className="text-[11px] font-bold uppercase tracking-wider text-apple-gray-600 flex items-center gap-1.5">
          <Linkedin className="w-3.5 h-3.5" /> LinkedIn Contacts
        </span>
        <button
          onClick={() => setCollapsedPersist(true)}
          aria-label="Collapse LinkedIn contacts"
          title="Collapse"
          className="w-8 h-8 rounded-lg flex items-center justify-center text-apple-gray-500 hover:bg-apple-gray-200 hover:text-apple-gray-800 transition-colors"
        >
          <ChevronRight className="w-[18px] h-[18px]" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 flex flex-col gap-2.5">
        {/* STATUS OVERVIEW — click to filter */}
        <section className="bg-surface border border-apple-blue-200 shadow-[0_0_0_1px_#d8e4ff,0_1px_3px_rgba(0,0,0,0.08)] rounded-lg flex-shrink-0 p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wide text-apple-gray-700">Status</span>
            <span className="text-[10px] text-apple-gray-500">
              {contactedCount} contacted{notContactedCount > 0 && ` · ${notContactedCount} not yet`}
            </span>
          </div>
          {contactedCount > 0 && (
            <div className="h-1.5 rounded-full bg-apple-gray-200 overflow-hidden mb-2.5 flex">
              {STATUSES.map(s => counts[s] > 0 && (
                <div
                  key={s}
                  className={CONTACT_STATUS_META[s].activeCls.split(' ')[0]}
                  style={{ width: `${(counts[s] / contactedCount) * 100}%` }}
                />
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 gap-1.5">
            {STATUSES.map(s => {
              const { label, cls, activeCls, Icon } = CONTACT_STATUS_META[s];
              const active = statusFilter === s;
              return (
                <button
                  key={s}
                  onClick={() => setStatusFilter(active ? null : s)}
                  title={active ? 'Show all' : `Only ${label.toLowerCase()}`}
                  className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md text-[11px] font-semibold transition-colors ${active ? activeCls : `${cls} hover:opacity-80`}`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                  <span className="ml-auto tabular-nums">{counts[s]}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* CONTACTS */}
        <section className="bg-surface border border-apple-gray-200 shadow-sm rounded-lg overflow-hidden flex-shrink-0">
          <div className="flex items-center gap-2 px-3 py-2.5 text-[11px] font-bold uppercase tracking-wide text-apple-gray-700">
            <Contact className="w-3.5 h-3.5 text-apple-gray-500" />
            Contacts
            <span className="bg-apple-gray-100 text-apple-gray-600 text-[10px] font-bold rounded-full px-1.5 py-px tracking-normal">{visible.length}</span>
            <button
              onClick={() => setAdding(a => !a)}
              title="Track a new LinkedIn contact"
              className="ml-auto flex items-center gap-1 text-[11px] font-medium normal-case tracking-normal text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
            >
              <Plus className="w-3 h-3" /> Add
            </button>
          </div>

          <div className="px-3 pb-3">
            {error && <p className="text-[11px] text-red-600 mb-2">{error}</p>}

            {adding && (
              <div className="flex flex-col gap-1.5 p-2 mb-2 rounded-lg border border-apple-blue-200 bg-apple-blue-50/40">
                <input
                  value={draft.name}
                  onChange={e => setDraft(d => ({ ...d, name: e.target.value, customer_id: null }))}
                  onKeyDown={e => { if (e.key === 'Enter') handleCreate(); }}
                  placeholder="Name *"
                  autoFocus
                  className="text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                />
                {customerCandidates.length > 0 && !draft.customer_id && (
                  <div className="flex flex-wrap gap-1">
                    {customerCandidates.map(c => (
                      <button
                        key={c.id}
                        onClick={() => setDraft({ name: c.name, title: c.title ?? '', linkedin_url: draft.linkedin_url, customer_id: c.id })}
                        title={`Use customer contact ${c.name}`}
                        className="text-[10.5px] rounded-full px-2 py-0.5 bg-surface border border-apple-gray-200 text-apple-gray-700 hover:border-apple-blue-300 hover:text-apple-blue-700 transition-colors"
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                )}
                <input
                  value={draft.title}
                  onChange={e => setDraft(d => ({ ...d, title: e.target.value }))}
                  placeholder="Title (e.g. CTO)"
                  className="text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                />
                <input
                  value={draft.linkedin_url}
                  onChange={e => setDraft(d => ({ ...d, linkedin_url: e.target.value }))}
                  placeholder="LinkedIn profile URL"
                  className="text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    onClick={() => setAdding(false)}
                    className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-gray-200 text-apple-gray-800 hover:bg-apple-gray-300 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleCreate}
                    disabled={!draft.name.trim() || busy}
                    className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    Add
                  </button>
                </div>
              </div>
            )}

            {visible.length === 0 ? (
              <p className="text-xs text-apple-gray-400 italic">
                {contacts.length === 0 ? 'No contacts yet — add one or save a generated outreach to start tracking.' : 'No contacts with this status'}
              </p>
            ) : (
              <div className="space-y-2">
                {visible.map(c => {
                  const meta = c.status ? CONTACT_STATUS_META[c.status] : null;
                  const isOpen = expanded.has(c.id);
                  return (
                    <div key={c.id} className="bx-li-contact border border-apple-gray-200 rounded-lg p-2.5">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className={`w-7 h-7 mt-0.5 rounded-full text-[10px] font-bold flex items-center justify-center flex-shrink-0 ${isBubbleLayout() ? '' : 'bg-apple-blue-50 text-apple-blue-700'}`}
                          style={isBubbleLayout() ? pastelAvatar(c.name, isDarkMode()) : undefined}
                        >
                          {initials(c.name)}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1 text-[13px] font-medium text-apple-gray-900 leading-snug">
                            <span className="min-w-0 [overflow-wrap:anywhere]">{c.name}</span>
                            {c.linkedin_url && (
                              <a
                                href={c.linkedin_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Open LinkedIn profile"
                                className="flex-shrink-0 text-apple-blue-600 hover:text-apple-blue-800"
                              >
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                            {meta && <span className={`bx-li-pill ml-auto px-1.5 py-px rounded-full text-[10.5px] font-semibold ${meta.cls}`}>{meta.label}</span>}
                          </div>
                          {c.title && <div className="text-[11px] text-apple-gray-500 leading-snug [overflow-wrap:anywhere]">{c.title}</div>}
                          <div className="text-[10.5px] text-apple-gray-400 mt-0.5">
                            {meta
                              ? `${meta.label} · ${fmtDate(c.status_changed_at || c.created_at)}`
                              : `No status · added ${fmtDate(c.created_at)}`}
                          </div>
                        </div>
                        <button
                          onClick={() => setPendingDelete(c)}
                          title="Delete contact"
                          className="flex-shrink-0 w-4 h-4 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>

                      {/* Info pasted by the user, summarized by the AI */}
                      {c.info_tldr ? (
                        <div className="mt-2 rounded-md bg-apple-blue-50/50 border border-apple-blue-100 p-2">
                          <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-apple-blue-700 mb-0.5">
                            <Sparkles className="w-3 h-3" /> TL;DR
                            {c.info_updated_at && (
                              <span className="font-normal normal-case tracking-normal text-apple-gray-400">· {fmtDate(c.info_updated_at)}</span>
                            )}
                            <button
                              onClick={() => setInfoContact(c)}
                              title="Edit the pasted info (the TL;DR is regenerated on save)"
                              className="ml-auto font-medium normal-case tracking-normal text-apple-blue-600 hover:text-apple-blue-700"
                            >
                              Edit info
                            </button>
                          </div>
                          <p className="text-[11.5px] text-apple-gray-800 whitespace-pre-wrap leading-snug">{c.info_tldr}</p>
                        </div>
                      ) : (
                        <button
                          onClick={() => setInfoContact(c)}
                          title="Paste info about this person (profile, posts, CV, …) — the AI turns it into a TL;DR used for outreaches"
                          className="mt-2 flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 -ml-1.5 hover:bg-apple-blue-50 whitespace-nowrap transition-colors"
                        >
                          <ClipboardPaste className="w-3 h-3" /> Add info
                        </button>
                      )}

                      {/* status switcher */}
                      <div className="grid grid-cols-4 gap-1 mt-2">
                        {STATUSES.map(s => {
                          const m = CONTACT_STATUS_META[s];
                          const active = c.status === s;
                          return (
                            <button
                              key={s}
                              onClick={() => handleStatus(c, s)}
                              disabled={busy}
                              title={active ? `${m.label} (click to clear)` : m.label}
                              aria-pressed={active}
                              className={`flex items-center justify-center py-1 rounded text-[10px] font-semibold transition-colors disabled:opacity-60 ${
                                active ? m.activeCls : 'bg-apple-gray-100 text-apple-gray-500 hover:bg-apple-gray-200'
                              }`}
                            >
                              <m.Icon className="w-3 h-3" />
                            </button>
                          );
                        })}
                      </div>

                      {/* linked outreaches */}
                      <div className="flex items-center gap-2 mt-2">
                        <button
                          onClick={() => toggleExpanded(c.id)}
                          className="flex items-center gap-1 text-[11px] text-apple-gray-600 hover:text-apple-gray-900 whitespace-nowrap"
                        >
                          <ChevronDown className={`w-3 h-3 transition-transform ${isOpen ? '' : '-rotate-90'}`} />
                          {c.outreaches.length} outreach{c.outreaches.length !== 1 ? 'es' : ''}
                        </button>
                        <button
                          onClick={() => onFollowUp(c)}
                          title={c.outreaches.length > 0 ? 'Generate a follow-up for this contact' : 'Generate the first outreach for this contact'}
                          className="ml-auto flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 whitespace-nowrap transition-colors"
                        >
                          {c.outreaches.length > 0
                            ? <><Reply className="w-3 h-3" /> Follow-up</>
                            : <><Send className="w-3 h-3" /> Create outreach</>}
                        </button>
                      </div>

                      {isOpen && (
                        <div className="mt-2 space-y-2">
                          {c.outreaches.length === 0 && (
                            <p className="text-[11px] text-apple-gray-400 italic">No outreach linked yet</p>
                          )}
                          {[...c.outreaches].reverse().map(o => (
                            <div key={o.id} className="rounded-md bg-apple-gray-50 border border-apple-gray-200 p-2">
                              <div className="flex items-center gap-1.5 text-[10px] text-apple-gray-500 mb-1">
                                <span>{fmtDate(o.created_at)}</span>
                                {o.prompt_name && <span className="truncate">· {o.prompt_name}</span>}
                                <button
                                  onClick={() => copyMessage(o.id, o.message)}
                                  title="Copy message"
                                  className="ml-auto flex-shrink-0 text-apple-gray-400 hover:text-apple-gray-700"
                                >
                                  {copiedId === o.id ? <Check className="w-3 h-3 text-green-600" /> : <Copy className="w-3 h-3" />}
                                </button>
                              </div>
                              <p className="text-[11.5px] text-apple-gray-800 whitespace-pre-wrap leading-snug">{o.message}</p>
                            </div>
                          ))}
                          <input
                            defaultValue={c.linkedin_url ?? ''}
                            key={`url-${c.id}-${c.linkedin_url ?? ''}`}
                            onBlur={e => handleSaveUrl(c, e.target.value)}
                            placeholder="LinkedIn profile URL"
                            className="w-full text-[11.5px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                          />
                          <textarea
                            value={notesDraft[c.id] ?? c.notes ?? ''}
                            onChange={e => setNotesDraft(d => ({ ...d, [c.id]: e.target.value }))}
                            onBlur={() => handleSaveNotes(c)}
                            placeholder="Notes (e.g. what they replied)…"
                            rows={2}
                            className="w-full text-[11.5px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800 resize-y"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {infoContact && (
        <ContactInfoModal
          contact={infoContact}
          onSaved={() => { setInfoContact(null); onContactsChange(); }}
          onClose={() => setInfoContact(null)}
        />
      )}

      {pendingDelete && (
        <ModalDialog
          title="Delete contact"
          message={`Delete "${pendingDelete.name}" from your LinkedIn tracking? The outreach messages are kept, but unlinked.`}
          confirmLabel="Delete"
          cancelLabel="Cancel"
          onConfirm={handleDelete}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}

export default LinkedInContactsRail;
