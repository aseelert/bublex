/**
 * LinkedInOutreachPage
 * ====================
 *
 * LinkedIn outreach for one account: choose one of the outreach prompts from
 * Settings → LinkedIn, attach templates, product tags and account information
 * (details + notes) and let the local LLM draft a message. Saving an outreach
 * links it to a LinkedIn contact, whose status (sent / accepted / responded /
 * ghosted) is tracked in the right rail.
 *
 * URL: /accounts/:id/linkedin
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Sparkles, Copy, Check, Save, RefreshCw, Settings as SettingsIcon, FileText, Building2,
  Linkedin, User, X, Trash2, AlertTriangle, Link2, Tag, ChevronRight, ClipboardPaste,
} from 'lucide-react';
import LinkedInContactsRail, { CONTACT_STATUS_META } from './LinkedInContactsRail';
import { getAccount, getAccountNotes, getAISettings, getCustomers } from '../../services/api';
import {
  generateLinkedInOutreach, getLinkedInContacts, getLinkedInOutreaches,
  createLinkedInContact, createLinkedInOutreach, deleteLinkedInOutreach,
  type LinkedInContact, type LinkedInOutreach,
} from '../../services/api/linkedin.api';
import type { OutreachPrompt, LinkedInOutreachTemplate } from '../../services/api/ai-settings.api';
import type { Account, CustomerWithAccounts, Note } from '../../types';
import { getAccountBrand, useAccountMask } from '../../utils/account';
import TopNav from '../common/TopNav';
import AiBubbles from '../common/AiBubbles';
import AiModelPill from '../common/AiModelPill';
import { useLayoutContext } from '../../contexts/LayoutContext';
import LinkedInOutreachBubble from './LinkedInOutreachBubble';
import { confirmDialog } from '../common/confirmDialog';
import { appStorage } from '../../utils/storage';

// LinkedIn caps connection-request notes at 300 characters.
const CONNECTION_NOTE_LIMIT = 300;
const DEFAULT_SELECTED_NOTES = 3;
const LS_PREFS = 'linkedinOutreachPrefs';

interface Prefs {
  promptId?: string;
  templateIds?: string[];
  productIds?: string[];
  includeDetails?: boolean;
  language?: 'de' | 'en';
}

function loadPrefs(): Prefs {
  try {
    return JSON.parse(appStorage.getItem(LS_PREFS) || '{}');
  } catch {
    return {};
  }
}

function fmtDate(value?: string): string {
  if (!value) return '';
  const hasTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value);
  const dt = new Date(hasTz ? value : `${value.replace(' ', 'T')}Z`);
  if (isNaN(dt.getTime())) return value;
  return dt.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

const chip = (active: boolean) =>
  `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${
    active ? 'bg-primary text-white hover:bg-primary-hover' : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'
  }`;

const inputCls =
  'w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg bg-surface focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent';

function LinkedInOutreachClassic() {
  const { id } = useParams<{ id: string }>();
  const bubble = useLayoutContext().layout === 'bubble';
  const routeAccountId = id ? parseInt(id, 10) : NaN;
  const [selectedAccount, setSelectedAccount] = useState<Account | null>(null);

  // Settings-driven options
  const [prompts, setPrompts] = useState<OutreachPrompt[]>([]);
  const [templates, setTemplates] = useState<LinkedInOutreachTemplate[]>([]);
  const [products, setProducts] = useState<LinkedInOutreachTemplate[]>([]);

  // Account data
  const [notes, setNotes] = useState<Note[]>([]);
  const [customers, setCustomers] = useState<CustomerWithAccounts[]>([]);
  const [contacts, setContacts] = useState<LinkedInContact[]>([]);
  const [outreaches, setOutreaches] = useState<LinkedInOutreach[]>([]);

  // Generator inputs
  const initialPrefs = useMemo(loadPrefs, []);
  const [promptId, setPromptId] = useState<string>(initialPrefs.promptId ?? '');
  const [templateIds, setTemplateIds] = useState<string[]>(initialPrefs.templateIds ?? []);
  // Empty = "No product": the message addresses no specific product.
  const [productIds, setProductIds] = useState<string[]>(initialPrefs.productIds ?? []);
  const [includeDetails, setIncludeDetails] = useState<boolean>(initialPrefs.includeDetails ?? true);
  const [language, setLanguage] = useState<'de' | 'en'>(initialPrefs.language ?? 'de');
  const [selectedNoteIds, setSelectedNoteIds] = useState<number[]>([]);
  const [contactId, setContactId] = useState<number | null>(null);
  const [recipientName, setRecipientName] = useState('');
  const [recipientTitle, setRecipientTitle] = useState('');
  const [recipientUrl, setRecipientUrl] = useState('');
  const [recipientCustomerId, setRecipientCustomerId] = useState<number | null>(null);
  const [additionalContext, setAdditionalContext] = useState('');

  // Output
  const [message, setMessage] = useState('');
  const [generatedWith, setGeneratedWith] = useState<{ prompt: string; templates: string[]; products: string[]; model?: string } | null>(null);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  // Text of the last saved outreach — prevents saving the same message twice.
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  useEffect(() => {
    appStorage.setItem(LS_PREFS, JSON.stringify({ promptId, templateIds, productIds, includeDetails, language }));
  }, [promptId, templateIds, productIds, includeDetails, language]);

  // Prompts + templates from Settings
  useEffect(() => {
    getAISettings()
      .then(s => {
        const p = s.linkedin_outreach_prompts ?? [];
        const t = s.linkedin_outreach_templates ?? [];
        const pr = s.linkedin_outreach_products ?? [];
        setProducts(pr);
        setProductIds(cur => cur.filter(id => pr.some(x => x.id === id)));
        setPrompts(p);
        setTemplates(t);
        setPromptId(cur => (p.some(x => x.id === cur) ? cur : p[0]?.id ?? ''));
        setTemplateIds(cur => cur.filter(id => t.some(x => x.id === id)));
      })
      .catch(err => {
        console.error('Failed to load LinkedIn prompts', err);
        setError('Failed to load LinkedIn prompts from settings');
      });
  }, []);

  const accountId = Number.isNaN(routeAccountId) ? undefined : routeAccountId;
  // Drop LLM responses that arrive after the user switched accounts.
  const accountIdRef = useRef(accountId);
  accountIdRef.current = accountId;

  const loadTracking = async (id: number) => {
    try {
      const [c, o] = await Promise.all([getLinkedInContacts(id), getLinkedInOutreaches(id)]);
      setContacts(c);
      setOutreaches(o);
    } catch (err) {
      console.error('Failed to load LinkedIn tracking', err);
    }
  };

  // Per-account data; reset the recipient and output on switch.
  useEffect(() => {
    setNotes([]);
    setCustomers([]);
    setContacts([]);
    setOutreaches([]);
    setSelectedAccount(null);
    setSelectedNoteIds([]);
    clearRecipient();
    setMessage('');
    setGeneratedWith(null);
    setSavedMessage(null);
    setSavedNotice(null);
    setError(null);
    if (!accountId) return;
    let active = true;
    getAccount(accountId)
      .then(a => active && setSelectedAccount(a))
      .catch(err => {
        console.error('Failed to load account', err);
        if (active) setError('Failed to load the account');
      });
    getAccountNotes(accountId, { skip: 0, limit: 200 })
      .then(list => {
        if (!active) return;
        const usable = list
          .filter(n => !n.is_archived && !n.is_sensitive)
          .sort((a, b) => new Date(b.updated_at || b.created_at).getTime() - new Date(a.updated_at || a.created_at).getTime());
        setNotes(usable);
        setSelectedNoteIds(usable.slice(0, DEFAULT_SELECTED_NOTES).map(n => n.id));
      })
      .catch(err => console.error('Failed to load notes', err));
    getCustomers({ account_id: accountId })
      .then(list => active && setCustomers(list))
      .catch(err => console.error('Failed to load customers', err));
    loadTracking(accountId);
    return () => { active = false; };
  }, [accountId]);

  const clearRecipient = () => {
    setContactId(null);
    setRecipientName('');
    setRecipientTitle('');
    setRecipientUrl('');
    setRecipientCustomerId(null);
  };

  const selectedContact = contacts.find(c => c.id === contactId) ?? null;
  const isFollowUp = !!selectedContact && selectedContact.outreaches.length > 0;
  const selectedPrompt = prompts.find(p => p.id === promptId);
  const isConnectionPrompt = !!selectedPrompt && /connection|vernetz|kontaktanfrage|300/i.test(`${selectedPrompt.id} ${selectedPrompt.name}`);
  const overLimit = isConnectionPrompt && message.length > CONNECTION_NOTE_LIMIT;

  // Follow-up prompt = id "followup" or a name containing follow-up / nachfass.
  const isFollowUpPrompt = (p: OutreachPrompt) => /follow|nachfass/i.test(`${p.id} ${p.name}`);

  // Switch to the follow-up prompt for contacts with earlier messages, and away
  // from it for first outreaches (only if a matching prompt exists).
  const matchPromptToRecipient = (hasEarlierMessages: boolean) => {
    const current = prompts.find(p => p.id === promptId);
    if (hasEarlierMessages && !(current && isFollowUpPrompt(current))) {
      const followUp = prompts.find(isFollowUpPrompt);
      if (followUp) setPromptId(followUp.id);
    } else if (!hasEarlierMessages && current && isFollowUpPrompt(current)) {
      const first = prompts.find(p => !isFollowUpPrompt(p));
      if (first) setPromptId(first.id);
    }
  };

  const pickContact = (c: LinkedInContact) => {
    matchPromptToRecipient(c.outreaches.length > 0);
    setContactId(c.id);
    setRecipientName(c.name);
    setRecipientTitle(c.title ?? '');
    setRecipientUrl(c.linkedin_url ?? '');
    setRecipientCustomerId(c.customer_id ?? null);
    document.getElementById('linkedin-recipient')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const pickCustomer = (c: CustomerWithAccounts) => {
    const tracked = contacts.find(ct => ct.customer_id === c.id);
    if (tracked) return pickContact(tracked);
    matchPromptToRecipient(false);
    setContactId(null);
    setRecipientName(c.name);
    setRecipientTitle(c.title ?? '');
    setRecipientUrl('');
    setRecipientCustomerId(c.id);
  };

  const toggleProduct = (id: string) =>
    setProductIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));

  const toggleTemplate = (id: string) =>
    setTemplateIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));

  const toggleNote = (id: number) =>
    setSelectedNoteIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));

  const handleGenerate = async () => {
    if (!accountId || !promptId) return;
    setGenerating(true);
    setError(null);
    setSavedNotice(null);
    try {
      const res = await generateLinkedInOutreach({
        account_id: accountId,
        prompt_id: promptId,
        template_ids: templateIds,
        product_ids: productIds,
        include_account_details: includeDetails,
        note_ids: selectedNoteIds,
        contact_id: contactId ?? undefined,
        recipient_name: recipientName.trim() || undefined,
        recipient_title: recipientTitle.trim() || undefined,
        additional_context: additionalContext.trim() || undefined,
        language,
      });
      if (accountIdRef.current !== accountId) return;
      setMessage(res.message);
      setSavedMessage(null);
      setGeneratedWith({
        prompt: res.prompt_name,
        templates: res.template_names,
        products: res.product_names ?? [],
        model: res.llm_model_used,
      });
    } catch (err: any) {
      console.error('Failed to generate outreach', err);
      if (accountIdRef.current !== accountId) return;
      setError(err?.response?.data?.detail || 'Failed to generate the outreach — is Ollama running?');
    } finally {
      setGenerating(false);
    }
  };

  // Save the message and link it to the recipient (creating the contact if new).
  const handleSaveAndTrack = async () => {
    if (!accountId || !message.trim() || !recipientName.trim()) return;
    setSaving(true);
    setError(null);
    try {
      let targetId = contactId;
      if (!targetId) {
        const created = await createLinkedInContact({
          account_id: accountId,
          name: recipientName.trim(),
          title: recipientTitle.trim() || null,
          linkedin_url: recipientUrl.trim()
            ? (/^https?:\/\//i.test(recipientUrl.trim()) ? recipientUrl.trim() : `https://${recipientUrl.trim()}`)
            : null,
          customer_id: recipientCustomerId,
        });
        targetId = created.id;
        setContactId(created.id);
      }
      await createLinkedInOutreach({
        account_id: accountId,
        contact_id: targetId,
        message: message.trim(),
        // Manually logged messages (nothing generated) carry no prompt name.
        prompt_name: generatedWith?.prompt ?? null,
        template_names: generatedWith?.templates.join(', ') || null,
        product_names: generatedWith?.products.join(', ') || null,
        llm_model_used: generatedWith?.model ?? null,
      });
      setSavedMessage(message.trim());
      // The next message (e.g. one logged manually) must not inherit this one's prompt/model.
      setGeneratedWith(null);
      setSavedNotice(`Saved and linked to ${recipientName.trim()}`);
      await loadTracking(accountId);
    } catch (err: any) {
      console.error('Failed to save outreach', err);
      setError(err?.response?.data?.detail || 'Failed to save the outreach');
    } finally {
      setSaving(false);
    }
  };

  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(cur => (cur === key ? null : cur)), 1500);
    } catch { /* clipboard unavailable */ }
  };

  const handleDeleteOutreach = async (o: LinkedInOutreach) => {
    if (!accountId || !(await confirmDialog({ title: 'Delete outreach?', message: 'Delete this saved outreach?', confirmLabel: 'Delete' }))) return;
    try {
      await deleteLinkedInOutreach(o.id);
      await loadTracking(accountId);
    } catch (err) {
      console.error('Failed to delete outreach', err);
    }
  };

  const brand = selectedAccount ? getAccountBrand(selectedAccount) : null;
  const maskNames = useAccountMask();
  const contactById = useMemo(() => new Map(contacts.map(c => [c.id, c])), [contacts]);

  return (
    <div className="bx-psrc bx-li h-screen flex flex-col bg-apple-gray-50">
    <TopNav />
    <div className="flex-1 flex overflow-hidden min-h-0">
      {/* Generator */}
      <div className="flex-1 min-w-0 overflow-y-auto">
        {!selectedAccount ? null : (
          <div className="bx-li-composer max-w-3xl mx-auto p-6 space-y-4">
            <nav className="flex items-center gap-1.5 text-sm text-apple-gray-500" aria-label="Breadcrumb">
              <Link to="/" className="hover:text-primary">Accounts</Link>
              <ChevronRight className="w-3.5 h-3.5" />
              <Link to={`/accounts/${selectedAccount.id}`} className="hover:text-primary">{selectedAccount.name}</Link>
              <ChevronRight className="w-3.5 h-3.5" />
              <span className="text-apple-gray-800 font-medium">LinkedIn Outreach</span>
            </nav>

            {/* Header */}
            <div className="bx-li-head flex items-center gap-3">
              {brand && (
                <div className="bx-li-bub p-2 rounded-lg" style={{ backgroundColor: brand.bgColor ? `${brand.bgColor}20` : undefined }}>
                  <brand.Icon className={`w-5 h-5 ${brand.text}`} style={{ color: brand.iconColor || brand.bgColor || undefined }} />
                </div>
              )}
              <div className="min-w-0">
                <h1 className={`text-xl font-semibold text-apple-gray-900 truncate ${maskNames ? 'blur-sm select-none' : ''}`}>
                  {selectedAccount.name}
                </h1>
                <p className="text-xs text-apple-gray-500">{bubble ? `LinkedIn outreach · ${contacts.length} contact${contacts.length === 1 ? '' : 's'} · ${outreaches.length} message${outreaches.length === 1 ? '' : 's'}` : 'LinkedIn Outreach'}</p>
              </div>
            </div>

            {/* 1. Prompt */}
            <section className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-apple-gray-900 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-apple-gray-400" /> Prompt
                </h3>
                <Link to="/settings?section=linkedin" className="text-xs text-apple-blue-600 hover:text-apple-blue-700 inline-flex items-center gap-1">
                  <SettingsIcon className="w-3.5 h-3.5" /> Manage prompts, templates & products
                </Link>
              </div>
              {prompts.length === 0 ? (
                <p className="text-sm text-apple-gray-500">No prompts yet — add one in Settings → LinkedIn Outreach.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {prompts.map(p => (
                    <button key={p.id} onClick={() => setPromptId(p.id)} className={chip(p.id === promptId)}>
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Product focus — none selected = address no product */}
            <section className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
              <h3 className="text-sm font-semibold text-apple-gray-900 flex items-center gap-2 mb-3">
                <Tag className="w-4 h-4 text-apple-gray-400" /> Product focus
                <span className="text-xs font-normal text-apple-gray-500">
                  {productIds.length === 0 ? '— no product is named' : `(${productIds.length} selected)`}
                </span>
              </h3>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => setProductIds([])} title="Don't address any specific product" className={chip(productIds.length === 0)}>
                  No product
                </button>
                {products.map(p => (
                  <button key={p.id} onClick={() => toggleProduct(p.id)} title={p.content} className={chip(productIds.includes(p.id))}>
                    {p.name}
                    {productIds.includes(p.id) && <X className="w-3 h-3" />}
                  </button>
                ))}
              </div>
              {products.length === 0 && (
                <p className="text-sm text-apple-gray-500 mt-2">No product tags yet — add some in Settings → LinkedIn Outreach.</p>
              )}
            </section>

            {/* 2. Recipient */}
            <section id="linkedin-recipient" className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-apple-gray-900 flex items-center gap-2">
                  <User className="w-4 h-4 text-apple-gray-400" /> Recipient
                </h3>
                {(recipientName || contactId) && (
                  <button onClick={clearRecipient} className="text-xs text-apple-gray-500 hover:text-apple-gray-800 inline-flex items-center gap-1">
                    <X className="w-3.5 h-3.5" /> Clear
                  </button>
                )}
              </div>

              {selectedContact && (
                <div className="mb-3 flex items-center gap-2 px-3 py-2 rounded-lg bg-apple-blue-50 text-sm text-apple-blue-800">
                  <Link2 className="w-4 h-4 flex-shrink-0" />
                  {isFollowUp ? (
                    <span className="min-w-0">
                      Follow-up for <strong>{selectedContact.name}</strong>
                      {selectedContact.status && (
                        <>
                          {' '}— status{' '}
                          <span className={`px-1.5 py-px rounded-full text-[11px] font-semibold ${CONTACT_STATUS_META[selectedContact.status].cls}`}>
                            {CONTACT_STATUS_META[selectedContact.status].label}
                          </span>
                        </>
                      )}
                      , {selectedContact.outreaches.length} earlier message{selectedContact.outreaches.length !== 1 ? 's' : ''} used as context.
                    </span>
                  ) : (
                    <span className="min-w-0">
                      First outreach for <strong>{selectedContact.name}</strong> — it will be linked to this tracked contact.
                    </span>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  value={recipientName}
                  onChange={e => { setRecipientName(e.target.value); setContactId(null); }}
                  placeholder="Name (optional for generating, needed to track)"
                  className={inputCls}
                />
                <input
                  value={recipientTitle}
                  onChange={e => setRecipientTitle(e.target.value)}
                  placeholder="Title / role (e.g. Head of Data)"
                  className={inputCls}
                />
                {!contactId && (
                  <input
                    value={recipientUrl}
                    onChange={e => setRecipientUrl(e.target.value)}
                    placeholder="LinkedIn profile URL (optional)"
                    className={`${inputCls} sm:col-span-2`}
                  />
                )}
              </div>

              {/* The TL;DR of the info pasted for this contact is part of the prompt */}
              {(() => {
                const picked = contactId ? contactById.get(contactId) : undefined;
                if (!picked) return null;
                return picked.info_tldr ? (
                  <p className="mt-2 text-[11px] text-apple-blue-700 flex items-center gap-1">
                    <Sparkles className="w-3 h-3" /> Tailored with the TL;DR of the info about {picked.name}
                  </p>
                ) : (
                  <p className="mt-2 text-[11px] text-apple-gray-500 flex items-center gap-1">
                    <ClipboardPaste className="w-3 h-3" />
                    Use "Add info" on this contact (right rail) to tailor the message to their background.
                  </p>
                );
              })()}

              {(contacts.length > 0 || customers.length > 0) && (
                <div className="mt-3 space-y-2">
                  {contacts.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-semibold uppercase text-apple-gray-500 mr-1">Contacted</span>
                      {contacts.map(c => (
                        <button
                          key={c.id}
                          onClick={() => pickContact(c)}
                          title={c.outreaches.length > 0 ? `Follow-up for ${c.name}` : `First outreach for ${c.name}`}
                          className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                            c.id === contactId ? 'bg-primary text-white' : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'
                          }`}
                        >
                          {c.name}
                        </button>
                      ))}
                    </div>
                  )}
                  {customers.filter(c => !contacts.some(ct => ct.customer_id === c.id)).length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-semibold uppercase text-apple-gray-500 mr-1">Customer contacts</span>
                      {customers
                        .filter(c => !contacts.some(ct => ct.customer_id === c.id))
                        .map(c => (
                          <button
                            key={c.id}
                            onClick={() => pickCustomer(c)}
                            className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                              !contactId && recipientCustomerId === c.id
                                ? 'bg-primary text-white'
                                : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'
                            }`}
                          >
                            {c.name}
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* 3. Templates & account information */}
            <section className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-apple-gray-900 flex items-center gap-2 mb-3">
                  <FileText className="w-4 h-4 text-apple-gray-400" /> Templates
                  {templateIds.length > 0 && <span className="text-xs font-normal text-apple-gray-500">({templateIds.length} selected)</span>}
                </h3>
                {templates.length === 0 ? (
                  <p className="text-sm text-apple-gray-500">No templates yet — add some in Settings → LinkedIn Outreach.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {templates.map(t => (
                      <button key={t.id} onClick={() => toggleTemplate(t.id)} title={t.content} className={chip(templateIds.includes(t.id))}>
                        {t.name}
                        {templateIds.includes(t.id) && <X className="w-3 h-3" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="border-t border-apple-gray-100 pt-4">
                <h3 className="text-sm font-semibold text-apple-gray-900 flex items-center gap-2 mb-3">
                  <Building2 className="w-4 h-4 text-apple-gray-400" /> Account information
                </h3>
                <label className="flex items-center gap-2 text-sm text-apple-gray-700 mb-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeDetails}
                    onChange={e => setIncludeDetails(e.target.checked)}
                    className="rounded border-apple-gray-300"
                  />
                  Account details (city, opportunities, known contacts)
                </label>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-semibold uppercase text-apple-gray-500">
                    Notes ({selectedNoteIds.length}/{notes.length})
                  </span>
                  {notes.length > 0 && (
                    <div className="flex gap-2 text-xs">
                      <button onClick={() => setSelectedNoteIds(notes.map(n => n.id))} className="text-apple-blue-600 hover:text-apple-blue-700">All</button>
                      <button onClick={() => setSelectedNoteIds([])} className="text-apple-blue-600 hover:text-apple-blue-700">None</button>
                    </div>
                  )}
                </div>
                {notes.length === 0 ? (
                  <p className="text-sm text-apple-gray-500">No notes for this account.</p>
                ) : (
                  <div className="max-h-48 overflow-y-auto rounded-lg border border-apple-gray-200 divide-y divide-apple-gray-100">
                    {notes.map(n => (
                      <label key={n.id} className="flex items-center gap-2.5 px-3 py-2 text-sm cursor-pointer hover:bg-apple-gray-50">
                        <input
                          type="checkbox"
                          checked={selectedNoteIds.includes(n.id)}
                          onChange={() => toggleNote(n.id)}
                          className="rounded border-apple-gray-300"
                        />
                        <span className="flex-1 min-w-0 truncate text-apple-gray-800">{n.title}</span>
                        <span className="text-xs text-apple-gray-400 flex-shrink-0">{fmtDate(n.created_at)}</span>
                      </label>
                    ))}
                  </div>
                )}
                <p className="text-[11px] text-apple-gray-400 mt-1.5">Archived and sensitive notes are never sent to the AI.</p>
              </div>

              <div className="border-t border-apple-gray-100 pt-4">
                <label className="block text-sm font-semibold text-apple-gray-900 mb-2">Additional instructions</label>
                <textarea
                  value={additionalContext}
                  onChange={e => setAdditionalContext(e.target.value)}
                  rows={3}
                  placeholder="e.g. We met at the Nimbus Summit booth, mention the nimbus.data webinar next month…"
                  className={`${inputCls} resize-y`}
                />
              </div>
            </section>

            {/* Generate */}
            <div className="flex items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1 bg-apple-gray-100 rounded-lg p-1">
                {(['de', 'en'] as const).map(l => (
                  <button
                    key={l}
                    onClick={() => setLanguage(l)}
                    className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                      language === l ? 'bg-surface text-apple-gray-900 shadow-sm' : 'text-apple-gray-600 hover:text-apple-gray-900'
                    }`}
                  >
                    {l === 'de' ? 'Deutsch' : 'English'}
                  </button>
                ))}
              </div>
              <button
                onClick={handleGenerate}
                disabled={generating || !promptId}
                className="px-5 py-2.5 bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors text-sm font-medium flex items-center gap-2 shadow-sm disabled:opacity-50"
              >
                {bubble && generating ? <AiBubbles variant="dots" /> : <Sparkles className={`w-4 h-4${generating ? ' ai-spinning' : ''}`} />}
                {generating ? 'Generating…' : generatedWith ? 'Regenerate' : 'Generate outreach'}
              </button>
              <AiModelPill feature="linkedin" />
            </div>

            {error && (
              <div className="p-3 rounded-lg flex items-center gap-2 bg-error-light text-error-dark border border-error text-sm">
                <AlertTriangle className="w-4 h-4 flex-shrink-0" /> {error}
              </div>
            )}

            {/* Result — always visible so a message can also be written or pasted and logged manually */}
            <section className="bx-li-draft bg-surface rounded-xl shadow-sm border border-apple-blue-200 p-5">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-sm font-semibold text-apple-gray-900 flex items-center gap-2">
                    <Linkedin className="w-4 h-4 text-apple-blue-600" /> Your outreach
                  </h3>
                  {generatedWith && (
                    <span className="text-[11px] text-apple-gray-400 truncate ml-3">
                      {generatedWith.prompt}
                      {generatedWith.products.length > 0 ? ` · ${generatedWith.products.join(', ')}` : ''}
                      {generatedWith.model ? ` · ${generatedWith.model}` : ''}
                    </span>
                  )}
                </div>
                {bubble && generating && <AiBubbles variant="field" label="Writing your message…" className="bx-li-flow mb-2" />}
                <textarea
                  value={message}
                  onChange={e => setMessage(e.target.value)}
                  rows={8}
                  disabled={generating}
                  placeholder={generating ? 'Generating…' : 'Generate a message above, or write/paste one you already sent to log it manually (pick or enter a recipient first).'}
                  className={`${inputCls} resize-y leading-relaxed`}
                />
                <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
                  <span className={`text-xs tabular-nums ${overLimit ? 'text-error font-medium' : 'text-apple-gray-500'}`}>
                    {message.length} characters
                    {isConnectionPrompt && ` / ${CONNECTION_NOTE_LIMIT}`}
                    {overLimit && ' — too long for a connection request'}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => copy('result', message)}
                      disabled={!message}
                      className="px-3 py-1.5 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg hover:bg-apple-gray-200 transition-colors disabled:opacity-50 inline-flex items-center gap-1.5"
                    >
                      {copied === 'result' ? <Check className="w-4 h-4 text-success" /> : <Copy className="w-4 h-4" />}
                      {copied === 'result' ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      onClick={handleSaveAndTrack}
                      disabled={!message.trim() || !recipientName.trim() || saving || generating || message.trim() === savedMessage}
                      title={
                        !recipientName.trim() ? 'Enter a recipient name to track this outreach'
                          : message.trim() === savedMessage ? 'Already saved'
                            : 'Save and link to the contact'
                      }
                      className="px-3 py-1.5 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors disabled:opacity-50 inline-flex items-center gap-1.5"
                    >
                      {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                      {message.trim() === savedMessage ? 'Saved' : isFollowUp ? 'Save as follow-up' : contactId ? 'Save outreach' : 'Save & track contact'}
                    </button>
                  </div>
                </div>
                {savedNotice && (
                  <p className="text-xs text-success mt-2 flex items-center gap-1"><Check className="w-3.5 h-3.5" /> {savedNotice}</p>
                )}
            </section>

            {/* History */}
            {outreaches.length > 0 && (
              <section className="bx-li-history bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
                <h3 className="text-sm font-semibold text-apple-gray-900 mb-3">
                  Saved outreaches <span className="text-xs font-normal text-apple-gray-500">({outreaches.length})</span>
                </h3>
                <div className="space-y-2.5">
                  {outreaches.map(o => {
                    const contact = o.contact_id ? contactById.get(o.contact_id) : undefined;
                    return (
                      <div key={o.id} className="bx-li-msg rounded-lg border border-apple-gray-200 p-3">
                        <div className="flex items-center gap-2 mb-1.5 text-xs text-apple-gray-500">
                          <span>{fmtDate(o.created_at)}</span>
                          {o.prompt_name && <span className="truncate">· {o.prompt_name}</span>}
                          {o.product_names && (
                            <span className="inline-flex items-center gap-1 truncate"><Tag className="w-3 h-3 flex-shrink-0" />{o.product_names}</span>
                          )}
                          <div className="ml-auto flex items-center gap-1.5 flex-shrink-0">
                            <span className="inline-flex items-center gap-1 text-apple-gray-700 max-w-[180px]" title="Sent to">
                              <User className="w-3.5 h-3.5 flex-shrink-0" />
                              <span className="truncate">{o.recipient_name || '—'}</span>
                            </span>
                            {contact?.status && (
                              <span className={`px-1.5 py-px rounded-full text-[11px] font-semibold ${CONTACT_STATUS_META[contact.status].cls}`}>
                                {CONTACT_STATUS_META[contact.status].label}
                              </span>
                            )}
                            <button onClick={() => copy(`o-${o.id}`, o.message)} title="Copy" className="p-1 text-apple-gray-400 hover:text-apple-gray-700">
                              {copied === `o-${o.id}` ? <Check className="w-3.5 h-3.5 text-success" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                            <button onClick={() => handleDeleteOutreach(o)} title="Delete" className="p-1 text-apple-gray-400 hover:text-error">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <p className="text-sm text-apple-gray-800 whitespace-pre-wrap">{o.message}</p>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {selectedAccount && (
        <LinkedInContactsRail
          accountId={selectedAccount.id}
          contacts={contacts}
          accountCustomers={customers}
          onContactsChange={() => loadTracking(selectedAccount.id)}
          onFollowUp={pickContact}
        />
      )}
    </div>
    </div>
  );
}

function LinkedInOutreachPage() {
  const bubble = useLayoutContext().layout === 'bubble';
  return bubble ? <LinkedInOutreachBubble /> : <LinkedInOutreachClassic />;
}

export default LinkedInOutreachPage;
