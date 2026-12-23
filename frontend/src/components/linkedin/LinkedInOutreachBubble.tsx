/**
 * LinkedInOutreachBubble
 * ======================
 *
 * Bubble version of /accounts/:id/linkedin: three columns on the canvas.
 *   left   contacts (search, filter chips, add contact)
 *   centre composer (contact card, prompt / templates / language / generate, draft, log a message)
 *   right  history (chat-like timeline of what was sent)
 * Holds the state and handlers; the columns are presentational.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIsActiveTab } from '../../contexts/PageTabsContext';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ChevronRight, Settings as SettingsIcon, Check } from 'lucide-react';
import { getAccount, getAccountNotes, getAISettings, getCustomers } from '../../services/api';
import {
  generateLinkedInOutreach, getLinkedInContacts, getLinkedInOutreaches,
  createLinkedInContact, createLinkedInOutreach, deleteLinkedInOutreach, updateLinkedInOutreach,
  updateLinkedInContact, deleteLinkedInContact,
  type LinkedInContact, type LinkedInContactStatus, type LinkedInOutreach,
} from '../../services/api/linkedin.api';
import type { OutreachPrompt, LinkedInOutreachTemplate } from '../../services/api/ai-settings.api';
import type { Account, CustomerWithAccounts, Note } from '../../types';
import { getAccountBrand } from '../../utils/account';
import TopNav from '../common/TopNav';
import ModalDialog from '../common/ModalDialog';
import AiModelPill from '../common/AiModelPill';
import { useCancelableRequest } from '../../hooks/useCancelableRequest';
import { isAiStopped } from '../../utils/ai/aiStop';
import { useAccountNameClass } from './useMaskAccountNames';
import ContactInfoModal from './ContactInfoModal';
import LinkedInContactsPanel from './LinkedInContactsPanel';
import LinkedInComposer, { type DraftMeta } from './LinkedInComposer';
import LinkedInHistory from './LinkedInHistory';
import {
  CONNECTION_NOTE_LIMIT, charInfo, isConnectionPromptName, isFollowUpPromptName, loadLastContact, loadPrefs,
  normalizeUrl, reconcilePrefs, saveLastContact, savePrefs, toggleLine,
} from './linkedinLogic';
import { confirmDialog } from '../common/confirmDialog';
import { errorText } from '../personal-sources/shared';

const DEFAULT_SELECTED_NOTES = 3;

/** What a link to this page can bring along: the person to write to, or a line for the instructions (a headline). */
interface OutreachLinkState { contactId?: number; opener?: string }

export default function LinkedInOutreachBubble() {
  const location = useLocation();
  const asked = location.state as OutreachLinkState | null;
  const { id } = useParams<{ id: string }>();
  const routeAccountId = id ? parseInt(id, 10) : NaN;
  const accountId = Number.isNaN(routeAccountId) ? undefined : routeAccountId;
  const [account, setAccount] = useState<Account | null>(null);
  const nameCls = useAccountNameClass();

  // Settings-driven options
  const [prompts, setPrompts] = useState<OutreachPrompt[]>([]);
  const [templates, setTemplates] = useState<LinkedInOutreachTemplate[]>([]);
  const [products, setProducts] = useState<LinkedInOutreachTemplate[]>([]);

  // Account data
  const [notes, setNotes] = useState<Note[]>([]);
  const [customers, setCustomers] = useState<CustomerWithAccounts[]>([]);
  const [contacts, setContacts] = useState<LinkedInContact[]>([]);
  const [outreaches, setOutreaches] = useState<LinkedInOutreach[]>([]);

  // Remembered choices (per browser)
  const initialPrefs = useMemo(() => loadPrefs(), []);
  const [promptId, setPromptId] = useState(initialPrefs.promptId ?? '');
  const [templateIds, setTemplateIds] = useState<string[]>(initialPrefs.templateIds ?? []);
  const [productIds, setProductIds] = useState<string[]>(initialPrefs.productIds ?? []);
  const [includeDetails, setIncludeDetails] = useState(initialPrefs.includeDetails ?? true);
  const [language, setLanguage] = useState<'de' | 'en'>(initialPrefs.language ?? 'de');
  const [selectedNoteIds, setSelectedNoteIds] = useState<number[]>([]);
  const [additionalContext, setAdditionalContext] = useState('');
  const [contextOpen, setContextOpen] = useState(false);
  const [contactId, setContactId] = useState<number | null>(null);

  // Output
  const [message, setMessage] = useState('');
  const [draftMeta, setDraftMeta] = useState<DraftMeta | null>(null);
  const [generating, setGenerating] = useState(false);
  const generateRequest = useCancelableRequest(); // the Stop button while the message is written
  const [saving, setSaving] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [noteMode, setNoteMode] = useState<boolean | null>(null); // null = decided by the prompt
  const [busy, setBusy] = useState(false);
  const [infoContact, setInfoContact] = useState<LinkedInContact | null>(null);
  const [pendingDelete, setPendingDelete] = useState<LinkedInContact | null>(null);

  useEffect(() => {
    savePrefs({ promptId, templateIds, productIds, includeDetails, language });
  }, [promptId, templateIds, productIds, includeDetails, language]);

  // Prompts + templates from Settings
  useEffect(() => {
    getAISettings()
      .then(s => {
        const p = s.linkedin_outreach_prompts ?? [];
        const t = s.linkedin_outreach_templates ?? [];
        const pr = s.linkedin_outreach_products ?? [];
        setPrompts(p);
        setTemplates(t);
        setProducts(pr);
        const r = reconcilePrefs(loadPrefs(), { promptIds: p.map(x => x.id), templateIds: t.map(x => x.id), productIds: pr.map(x => x.id) });
        setPromptId(r.promptId);
        setTemplateIds(r.templateIds);
        setProductIds(r.productIds);
      })
      .catch(err => {
        console.error('Failed to load LinkedIn prompts', err);
        setError('Failed to load LinkedIn prompts from settings');
      });
  }, []);

  // Drop LLM responses that arrive after the user switched accounts.
  const accountIdRef = useRef(accountId);
  accountIdRef.current = accountId;
  const restoredFor = useRef<number | null>(null);

  const loadTracking = useCallback(async (aid: number) => {
    try {
      const [c, o] = await Promise.all([getLinkedInContacts(aid), getLinkedInOutreaches(aid)]);
      if (accountIdRef.current !== aid) return;
      setContacts(c);
      setOutreaches(o);
    } catch (err) {
      console.error('Failed to load LinkedIn tracking', err);
    }
  }, []);

  useEffect(() => {
    setNotes([]); setCustomers([]); setContacts([]); setOutreaches([]); setAccount(null);
    setSelectedNoteIds([]); setContactId(null); setMessage(''); setDraftMeta(null);
    setSavedMessage(null); setError(null); setAdditionalContext('');
    restoredFor.current = null;
    if (!accountId) return;
    let active = true;
    getAccount(accountId)
      .then(a => active && setAccount(a))
      .catch(err => { console.error('Failed to load account', err); if (active) setError('Failed to load the account'); });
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
  }, [accountId, loadTracking]);

  // Opened from a headline (News page): it is in the instructions, and they are open to be read
  const opener = asked?.opener;
  useEffect(() => {
    if (!opener) return;
    setAdditionalContext(text => (text.includes(opener) ? text : toggleLine(text, opener)));
    setContextOpen(true);
  }, [opener, location.key, accountId]);

  const selectedContact = contacts.find(c => c.id === contactId) ?? null;
  const selectedPrompt = prompts.find(p => p.id === promptId);
  const autoConnection = !!selectedPrompt && isConnectionPromptName(selectedPrompt.id, selectedPrompt.name);
  const connectionNote = noteMode ?? autoConnection;
  const chars = charInfo(message, connectionNote ? CONNECTION_NOTE_LIMIT : null);

  // Switch to the follow-up prompt for contacts with earlier messages, and away from it for first outreaches.
  const matchPromptToRecipient = useCallback((hasEarlier: boolean) => {
    const current = prompts.find(p => p.id === promptId);
    const isFu = (p: OutreachPrompt) => isFollowUpPromptName(p.id, p.name);
    if (hasEarlier && !(current && isFu(current))) {
      const fu = prompts.find(isFu);
      if (fu) setPromptId(fu.id);
    } else if (!hasEarlier && current && isFu(current)) {
      const first = prompts.find(p => !isFu(p));
      if (first) setPromptId(first.id);
    }
  }, [prompts, promptId]);

  const pickContact = useCallback((c: LinkedInContact | null) => {
    if (c) matchPromptToRecipient(c.outreaches.length > 0);
    setContactId(c ? c.id : null);
    if (accountId) saveLastContact(accountId, c ? c.id : null);
    setSavedMessage(null);
  }, [accountId, matchPromptToRecipient]);

  // Open the contact the link asks for (once per visit), else the one that was open last time (once per account),
  // when the contacts arrived.
  const askedId = asked?.contactId;
  const openedFor = useRef('');
  useEffect(() => {
    if (!accountId || contacts.length === 0 || prompts.length === 0) return;
    const fromLink = askedId != null && openedFor.current !== location.key;
    if (!fromLink && restoredFor.current === accountId) return;
    restoredFor.current = accountId;
    openedFor.current = location.key;
    const wanted = fromLink ? askedId : loadLastContact(accountId);
    const c = contacts.find(x => x.id === wanted);
    if (c) pickContact(c);
  }, [accountId, contacts, prompts, pickContact, askedId, location.key]);

  const flash = (text: string) => {
    setToast(text);
    window.setTimeout(() => setToast(cur => (cur === text ? null : cur)), 1800);
  };

  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      flash('Copied to clipboard');
      window.setTimeout(() => setCopied(cur => (cur === key ? null : cur)), 1500);
    } catch { flash('Copy is not available in this browser'); }
  };

  const toggle = <T,>(setter: (fn: (prev: T[]) => T[]) => void, v: T) =>
    setter(prev => (prev.includes(v) ? prev.filter(x => x !== v) : [...prev, v]));

  const handleGenerate = useCallback(async () => {
    if (!accountId || !promptId || generating) return;
    setGenerating(true);
    setError(null);
    const signal = generateRequest.start();
    try {
      const res = await generateLinkedInOutreach({
        account_id: accountId,
        prompt_id: promptId,
        template_ids: templateIds,
        product_ids: productIds,
        include_account_details: includeDetails,
        note_ids: selectedNoteIds,
        contact_id: contactId ?? undefined,
        recipient_name: selectedContact?.name || undefined,
        recipient_title: selectedContact?.title?.trim() || undefined,
        additional_context: additionalContext.trim() || undefined,
        language,
      }, signal);
      if (accountIdRef.current !== accountId) return;
      setMessage(res.message);
      setSavedMessage(null);
      setDraftMeta({ prompt: res.prompt_name, templates: res.template_names, products: res.product_names ?? [], model: res.llm_model_used });
    } catch (err: any) {
      if (isAiStopped(err)) return; // stopped: the draft shown before stays
      console.error('Failed to generate outreach', err);
      if (accountIdRef.current !== accountId) return;
      setError(err?.response?.data?.detail || 'Failed to generate the outreach. Is Ollama running?');
    } finally {
      if (!signal.aborted) setGenerating(false);
    }
  }, [generateRequest, accountId, promptId, generating, templateIds, productIds, includeDetails, selectedNoteIds, contactId, selectedContact, additionalContext, language]);

  // Cmd/Ctrl + Enter generates.
  const generateRef = useRef(handleGenerate);
  generateRef.current = handleGenerate;
  // A page kept open in a background tab must not react to the shortcuts of the current page
  const tabActive = useIsActiveTab();
  const tabActiveRef = useRef(tabActive);
  tabActiveRef.current = tabActive;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!tabActiveRef.current) return;
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.defaultPrevented) {
        e.preventDefault();
        generateRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Save a message (generated or written by hand) and link it to the selected contact.
  const saveMessage = async (text: string, meta: DraftMeta | null, sentOn?: string): Promise<boolean> => {
    if (!accountId || !selectedContact || !text.trim()) return false;
    setSaving(true);
    setError(null);
    try {
      await createLinkedInOutreach({
        account_id: accountId,
        contact_id: selectedContact.id,
        message: text.trim(),
        prompt_name: meta?.prompt ?? null,
        template_names: meta?.templates.join(', ') || null,
        product_names: meta?.products.join(', ') || null,
        llm_model_used: meta?.model ?? null,
        ...(sentOn ? { sent_on: sentOn } : {}),
      });
      await loadTracking(accountId);
      flash(`Saved and linked to ${selectedContact.name}`);
      return true;
    } catch (err: any) {
      console.error('Failed to save outreach', err);
      setError(errorText(err, 'Failed to save the outreach'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDraft = async () => {
    if (await saveMessage(message, draftMeta)) {
      setSavedMessage(message.trim());
      setDraftMeta(null);
    }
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

  const handleEditOutreach = async (o: LinkedInOutreach, text: string): Promise<boolean> => {
    if (!accountId) return false;
    setError(null);
    try {
      await updateLinkedInOutreach(o.id, { message: text });
      await loadTracking(accountId);
      flash('Message changed');
      return true;
    } catch (err) {
      console.error('Failed to change outreach', err);
      setError(errorText(err, 'Failed to change the message'));
      return false;
    }
  };

  // ----- contacts -----
  const runContact = async (fn: () => Promise<unknown>, failMsg: string): Promise<boolean> => {
    if (!accountId) return false;
    setBusy(true);
    setError(null);
    try {
      await fn();
      await loadTracking(accountId);
      return true;
    } catch (err) {
      console.error(failMsg, err);
      setError(errorText(err, failMsg));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleAddContact = async (draft: { name: string; title: string; linkedin_url: string; customer_id: number | null }) => {
    if (!accountId) return false;
    let createdId: number | null = null;
    const ok = await runContact(async () => {
      const created = await createLinkedInContact({
        account_id: accountId,
        name: draft.name.trim(),
        title: draft.title.trim() || null,
        linkedin_url: normalizeUrl(draft.linkedin_url) || null,
        customer_id: draft.customer_id,
      });
      createdId = created.id;
    }, 'Failed to add the contact');
    if (ok && createdId != null) { setContactId(createdId); saveLastContact(accountId, createdId); }
    return ok;
  };

  const handleStatus = (c: LinkedInContact, status: LinkedInContactStatus) =>
    runContact(() => updateLinkedInContact(c.id, { status: c.status === status ? null : status }), 'Failed to update the status');

  const handleEditContact = (c: LinkedInContact, patch: { name: string; title: string; linkedin_url: string; notes: string }) =>
    runContact(() => updateLinkedInContact(c.id, {
      name: patch.name.trim() || c.name,
      title: patch.title.trim() || null,
      linkedin_url: normalizeUrl(patch.linkedin_url) || null,
      notes: patch.notes.trim() || null,
    }), 'Failed to save the contact');

  const confirmDelete = async () => {
    const c = pendingDelete;
    setPendingDelete(null);
    if (!c) return;
    if (await runContact(() => deleteLinkedInContact(c.id), 'Failed to delete the contact') && c.id === contactId) {
      setContactId(null);
      if (accountId) saveLastContact(accountId, null);
    }
  };

  const brand = account ? getAccountBrand(account) : null;
  const messageCount = outreaches.length;

  return (
    <div className="bx-lx bx-lx-page h-screen flex flex-col">
      <TopNav />
      <div className="bx-lx-main flex-1 min-h-0 flex flex-col">
        {account && (
          <header className="bx-lx-pagehead">
            <div className="bx-lx-headline">
              {brand && (
                <span className="bx-lx-acc-ic is-lg" style={{ backgroundColor: brand.bgColor ? `${brand.bgColor}26` : undefined }}>
                  <brand.Icon className="w-6 h-6" style={{ color: brand.iconColor || brand.bgColor || undefined }} />
                </span>
              )}
              <div className="min-w-0">
                <nav className="bx-lx-crumbs" aria-label="Breadcrumb">
                  <Link to="/linkedin">LinkedIn</Link>
                  <ChevronRight className="w-3 h-3" />
                  <Link to={`/accounts/${account.id}`} className={nameCls}>{account.name}</Link>
                </nav>
                <h1 className={nameCls}>{account.name}</h1>
              </div>
            </div>
            <div className="bx-lx-headmeta">
              <span>{contacts.length} contact{contacts.length === 1 ? '' : 's'}</span>
              <span>{messageCount} message{messageCount === 1 ? '' : 's'}</span>
              <Link to="/settings?section=linkedin" className="bx-lx-pill-link">
                <SettingsIcon className="w-3.5 h-3.5" /> Prompts, templates and products
              </Link>
            </div>
          </header>
        )}

        {account && (
          <div className="bx-lx-cols">
            <LinkedInContactsPanel
              contacts={contacts}
              customers={customers}
              selectedId={contactId}
              busy={busy}
              onSelect={pickContact}
              onAdd={handleAddContact}
            />
            <LinkedInComposer
              accountId={account.id}
              contact={selectedContact}
              busy={busy}
              onStatus={handleStatus}
              onEdit={handleEditContact}
              onDeleteContact={c => setPendingDelete(c)}
              onOpenInfo={c => setInfoContact(c)}
              prompts={prompts}
              templates={templates}
              products={products}
              promptId={promptId}
              onPrompt={setPromptId}
              templateIds={templateIds}
              onTemplate={tid => toggle<string>(setTemplateIds, tid)}
              productIds={productIds}
              onProduct={pid => toggle<string>(setProductIds, pid)}
              onNoProduct={() => setProductIds([])}
              language={language}
              onLanguage={setLanguage}
              includeDetails={includeDetails}
              onIncludeDetails={setIncludeDetails}
              notes={notes}
              selectedNoteIds={selectedNoteIds}
              onToggleNote={nid => toggle<number>(setSelectedNoteIds, nid)}
              onSelectNotes={setSelectedNoteIds}
              additionalContext={additionalContext}
              onAdditionalContext={setAdditionalContext}
              contextOpen={contextOpen}
              onContextOpen={setContextOpen}
              generating={generating}
              onGenerate={handleGenerate}
              onStopGenerate={() => { generateRequest.stop(); setGenerating(false); }}
              modelPill={<AiModelPill feature="linkedin" />}
              message={message}
              onMessage={m => setMessage(m)}
              draftMeta={draftMeta}
              chars={chars}
              connectionNote={connectionNote}
              onToggleNoteMode={() => setNoteMode(!connectionNote)}
              saving={saving}
              alreadySaved={!!message.trim() && message.trim() === savedMessage}
              isFollowUp={!!selectedContact && selectedContact.outreaches.length > 0}
              onSaveDraft={handleSaveDraft}
              onLogManual={(text, sentOn) => saveMessage(text, null, sentOn)}
              copied={copied}
              onCopy={copy}
              error={error}
            />
            <LinkedInHistory
              outreaches={outreaches}
              contacts={contacts}
              selected={selectedContact}
              copied={copied}
              onCopy={copy}
              onDelete={handleDeleteOutreach}
              onEdit={handleEditOutreach}
            />
          </div>
        )}
      </div>

      {toast && (
        <div className="bx-lx-toast" role="status"><Check className="w-4 h-4" /> {toast}</div>
      )}

      {infoContact && (
        <ContactInfoModal
          contact={infoContact}
          onSaved={() => { setInfoContact(null); if (accountId) loadTracking(accountId); }}
          onClose={() => setInfoContact(null)}
        />
      )}
      {pendingDelete && (
        <ModalDialog
          title="Delete contact"
          message={`Delete "${pendingDelete.name}" from your LinkedIn tracking? The outreach messages are kept, but unlinked.`}
          confirmLabel="Delete"
          cancelLabel="Cancel"
          onConfirm={confirmDelete}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}
