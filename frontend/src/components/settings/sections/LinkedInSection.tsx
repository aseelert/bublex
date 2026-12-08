import { useEffect, useState } from 'react';
import { Linkedin, MessageSquareText, FileText, Tag, Plus, RefreshCw, X } from 'lucide-react';
import type { AISettings, OutreachPrompt, LinkedInOutreachTemplate } from '../../../services/api';
import { getAISettings, updateAISettings, critiquePrompt } from '../../../services/api';
import { PromptCard } from './PromptCard';
import { SectionHeader } from './SectionHeader';
import { useLayoutContext } from '../../../contexts/LayoutContext';
import { confirmDialog } from '../../common/confirmDialog';

const PROMPT_DESCRIPTION =
  'Selectable in the LinkedIn outreach page. Placeholders: {account_context} (account details + selected notes), {recipient} (name, role, earlier messages), ' +
  '{templates} (selected templates), {products} (selected product tags, or "none"), ' +
  '{additional_context} (your extra instructions), {lang_instruction} (German / English). ' +
  'Blocks whose placeholder is missing are appended at the end (products only when selected).';

const TEMPLATE_DESCRIPTION =
  'Example message the AI uses for tone and structure. Attach one or more in the LinkedIn outreach page. Use [brackets] for parts the AI should fill in.';

const NEW_PROMPT =
  'Write a short, personal LinkedIn message to the recipient below. {lang_instruction}\n\n' +
  'Use ONLY facts from the context. No emojis, no hashtags, no marketing language.\n\n' +
  '# RECIPIENT\n{recipient}\n\n# ACCOUNT CONTEXT\n<context>\n{account_context}\n</context>\n\n' +
  '# TEMPLATES\n{templates}\n\n# ADDITIONAL INSTRUCTIONS\n{additional_context}\n\n' +
  'Return ONLY the message text.';

const PRODUCT_DESCRIPTION =
  'Product tag selectable in the LinkedIn outreach page to tailor an outreach. The text below is what the AI is told about the product — keep it short and factual.';

const NEW_TEMPLATE = 'Hi [first name], …';
const NEW_PRODUCT = 'One sentence on what the product does.';

type ListField = 'linkedin_outreach_prompts' | 'linkedin_outreach_templates' | 'linkedin_outreach_products';
type Item = { id: string; name: string; text: string };

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// All lists share one editor; prompts store `prompt`, templates/products `content`.
const toItems = (s: AISettings, field: ListField): Item[] =>
  field === 'linkedin_outreach_prompts'
    ? (s.linkedin_outreach_prompts ?? []).map((p) => ({ id: p.id, name: p.name, text: p.prompt }))
    : (s[field] ?? []).map((t) => ({ id: t.id, name: t.name, text: t.content }));

const fromItems = (field: ListField, items: Item[]): Partial<AISettings> =>
  field === 'linkedin_outreach_prompts'
    ? { linkedin_outreach_prompts: items.map((i): OutreachPrompt => ({ id: i.id, name: i.name, prompt: i.text })) }
    : { [field]: items.map((i): LinkedInOutreachTemplate => ({ id: i.id, name: i.name, content: i.text })) };

const NEW_ITEM: Record<ListField, { name: string; text: string }> = {
  linkedin_outreach_prompts: { name: 'New outreach prompt', text: NEW_PROMPT },
  linkedin_outreach_templates: { name: 'New template', text: NEW_TEMPLATE },
  linkedin_outreach_products: { name: 'New product', text: NEW_PRODUCT },
};

export function LinkedInSection() {
  const bubble = useLayoutContext().layout === 'bubble';
  // Local drafts + last-saved server copy per list (saving one card must not
  // persist unsaved edits of another).
  const [drafts, setDrafts] = useState<Record<ListField, Item[]> | null>(null);
  const [saved, setSaved] = useState<Record<ListField, Item[]>>({
    linkedin_outreach_prompts: [], linkedin_outreach_templates: [], linkedin_outreach_products: [],
  });
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [critiquingKey, setCritiquingKey] = useState<string | null>(null);
  const [critiques, setCritiques] = useState<Record<string, string | undefined>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getAISettings()
      .then((s) => {
        if (cancelled) return;
        const next = {
          linkedin_outreach_prompts: toItems(s, 'linkedin_outreach_prompts'),
          linkedin_outreach_templates: toItems(s, 'linkedin_outreach_templates'),
          linkedin_outreach_products: toItems(s, 'linkedin_outreach_products'),
        };
        setDrafts(next);
        setSaved(next);
      })
      .catch((err) => {
        if (!cancelled) setError('Failed to load LinkedIn settings');
        console.error('Failed to load LinkedIn settings', err);
      });
    return () => { cancelled = true; };
  }, []);

  const key = (field: ListField, id: string) => `${field}:${id}`;

  const persist = async (field: ListField, items: Item[]) => {
    const s = await updateAISettings(fromItems(field, items));
    setSaved((prev) => ({ ...prev, [field]: toItems(s, field) }));
  };

  const setItem = (field: ListField, id: string, patch: Partial<Item>) =>
    setDrafts((prev) => (prev ? { ...prev, [field]: prev[field].map((i) => (i.id === id ? { ...i, ...patch } : i)) } : prev));

  const toggleOpen = (k: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      next.has(k) ? next.delete(k) : next.add(k);
      return next;
    });

  const handleAdd = async (field: ListField) => {
    const item: Item = { id: newId(), ...NEW_ITEM[field] };
    setDrafts((prev) => (prev ? { ...prev, [field]: [...prev[field], item] } : prev));
    setOpen((prev) => new Set(prev).add(key(field, item.id)));
    setError(null);
    try {
      await persist(field, [...saved[field], item]);
    } catch (err) {
      setError('Failed to add');
      console.error('Failed to add LinkedIn item', err);
    }
  };

  const handleSave = async (field: ListField, id: string) => {
    const draft = drafts?.[field].find((i) => i.id === id);
    if (!draft) return;
    if (!draft.name.trim()) {
      setError('Every prompt and template needs a name');
      return;
    }
    const k = key(field, id);
    setSavingKey(k);
    setError(null);
    try {
      const exists = saved[field].some((i) => i.id === id);
      await persist(field, exists ? saved[field].map((i) => (i.id === id ? draft : i)) : [...saved[field], draft]);
      setSavedKey(k);
      setTimeout(() => setSavedKey((cur) => (cur === k ? null : cur)), 2000);
    } catch (err) {
      setError('Failed to save');
      console.error('Failed to save LinkedIn item', err);
    } finally {
      setSavingKey((cur) => (cur === k ? null : cur));
    }
  };

  const handleDelete = async (field: ListField, id: string) => {
    const draft = drafts?.[field].find((i) => i.id === id);
    if (!(await confirmDialog({ title: 'Delete item?', message: `Delete "${draft?.name ?? ''}"?`, confirmLabel: 'Delete' }))) return;
    setError(null);
    try {
      await persist(field, saved[field].filter((i) => i.id !== id));
      setDrafts((prev) => (prev ? { ...prev, [field]: prev[field].filter((i) => i.id !== id) } : prev));
    } catch (err) {
      setError('Failed to delete');
      console.error('Failed to delete LinkedIn item', err);
    }
  };

  const handleCritique = async (k: string, text: string) => {
    setCritiquingKey(k);
    setError(null);
    try {
      const { critique } = await critiquePrompt(text);
      setCritiques((prev) => ({ ...prev, [k]: critique }));
    } catch (err) {
      setError('Failed to critique prompt');
      console.error('Failed to critique prompt', err);
    } finally {
      setCritiquingKey((cur) => (cur === k ? null : cur));
    }
  };

  const renderList = (field: ListField, title: string, icon: React.ReactNode, description: string, namePlaceholder: string) => {
    const items = drafts?.[field] ?? [];
    const isPrompt = field === 'linkedin_outreach_prompts';
    return (
      <div className={`bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5 ${bubble ? 'bz-card bz-li-card' : ''}`}>
        <div className={`flex items-center justify-between mb-3 ${bubble ? 'bz-card-h' : ''}`}>
          <h3 className="text-base font-semibold text-apple-gray-900 flex items-center gap-2">
            {icon} {title}
            <span className={`text-[11px] font-semibold rounded-full px-1.5 py-px bg-apple-gray-100 text-apple-gray-600 ${bubble ? 'bz-cnt' : ''}`}>{items.length}</span>
          </h3>
          <button
            onClick={() => handleAdd(field)}
            disabled={!drafts}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-apple-gray-600 bg-apple-gray-50 border border-apple-gray-200 rounded-lg hover:bg-apple-gray-100 disabled:opacity-50 transition-colors ${bubble ? 'bz-pill' : ''}`}
          >
            <Plus className="w-3.5 h-3.5" /> {bubble ? 'New' : 'Add'}
          </button>
        </div>
        {bubble && <p className="bz-sub">{description.split('. ')[0].replace(/\.$/, '')}.</p>}
        {items.length === 0 ? (
          <p className="text-sm text-apple-gray-500">None yet — click Add.</p>
        ) : (
          <div className="space-y-2">
            {items.map((item) => {
              const k = key(field, item.id);
              return (
                <PromptCard
                  key={k}
                  label={item.name}
                  description={description}
                  value={item.text}
                  rows={isPrompt ? 14 : field === 'linkedin_outreach_products' ? 3 : 6}
                  isOpen={open.has(k)}
                  isSaving={savingKey === k}
                  isSaved={savedKey === k}
                  isCritiquing={critiquingKey === k}
                  critique={critiques[k]}
                  onToggle={() => toggleOpen(k)}
                  onChange={(text) => setItem(field, item.id, { text })}
                  onNameChange={(name) => setItem(field, item.id, { name })}
                  namePlaceholder={namePlaceholder}
                  onSave={() => handleSave(field, item.id)}
                  onCritique={isPrompt ? () => handleCritique(k, item.text) : undefined}
                  onDismissCritique={() => setCritiques((p) => ({ ...p, [k]: undefined }))}
                  onDelete={() => handleDelete(field, item.id)}
                />
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={`space-y-5 ${bubble ? 'bz-linkedin' : ''}`}>
      {bubble ? (
        <SectionHeader
          title="LinkedIn outreach"
          description="Prompts, templates and product tags used by the LinkedIn outreach page to generate outreach messages with your local model."
          badge={drafts ? (
            <span className="bz-status">
              ● {drafts.linkedin_outreach_prompts.length} prompts · {drafts.linkedin_outreach_templates.length} templates · {drafts.linkedin_outreach_products.length} products
            </span>
          ) : undefined}
        />
      ) : (
        <>
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-semibold text-apple-gray-900 flex items-center gap-2">
              <Linkedin className="w-5 h-5 text-apple-gray-500" /> LinkedIn Outreach
            </h2>
          </div>
          <p className="text-sm text-apple-gray-600 -mt-2">
            Prompts, templates and product tags used by the LinkedIn outreach page to generate outreach messages with your local model.
          </p>
        </>
      )}

      {error && (
        <div role="alert" className="flex items-center gap-2 text-sm text-error bg-error-light border border-error rounded-lg px-3 py-2">
          <X className="w-4 h-4 flex-shrink-0" /> {error}
        </div>
      )}

      {!drafts ? (
        <div className="flex items-center gap-2 text-sm text-apple-gray-500 py-8 justify-center">
          <RefreshCw className="w-4 h-4 animate-spin" /> Loading…
        </div>
      ) : (
        <>
          {renderList('linkedin_outreach_prompts', 'Prompts', <MessageSquareText className="w-4 h-4 text-apple-gray-400" />, PROMPT_DESCRIPTION, 'Name shown in the LinkedIn outreach page')}
          {renderList('linkedin_outreach_templates', 'Templates', <FileText className="w-4 h-4 text-apple-gray-400" />, TEMPLATE_DESCRIPTION, 'Template name')}
          {renderList('linkedin_outreach_products', 'Product tags', <Tag className="w-4 h-4 text-apple-gray-400" />, PRODUCT_DESCRIPTION, 'Product name (e.g. Nimbus Orchestrate)')}
        </>
      )}
    </div>
  );
}
