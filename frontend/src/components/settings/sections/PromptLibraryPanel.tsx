import { useEffect, useRef, useState } from 'react';
import { useDialogClose, useEscapeClose } from '../../../hooks/useDialogClose';
import UnsavedChangesDialog from '../../common/UnsavedChangesDialog';
import { Plus, Pencil, Copy, Trash2, X, Languages, Lock } from 'lucide-react';
import {
  assignPrompt,
  createCustomPrompt,
  deleteCustomPrompt,
  duplicateCustomPrompt,
  promptErrorMessage,
  updateCustomPrompt,
  type CustomPrompt,
  type PromptApplication,
  type PromptAssignment,
  type PromptLanguage,
} from '../../../services/api/prompts.api';
import SmartTextarea from '../../common/SmartTextarea';
import BxSelect from '../../common/BxSelect';

const LANGUAGE_LABEL: Record<string, string> = { de: 'Deutsch', en: 'English', any: 'Any language' };
const langKey = (l: PromptLanguage) => l ?? 'any';

interface FormState {
  id?: number;
  name: string;
  language: PromptLanguage;
  model_hint: string;
  description: string;
  body: string;
}

interface Props {
  app: PromptApplication;
  prompts: CustomPrompt[];
  assignment?: PromptAssignment;
  /** Reload library data after any change. */
  onChanged: () => Promise<void> | void;
  onError: (message: string | null) => void;
}

/**
 * Custom prompts of ONE application area (a "group"): which prompt the feature uses
 * (System or a custom one), and create / edit / duplicate / language-variant / delete.
 * Lives under the system prompts of the same group in Settings → AI / Ollama → Prompts,
 * so a custom prompt is only offered to — and usable by — the AI features of its group.
 */
export function PromptLibraryPanel({ app, prompts, assignment, onChanged, onError }: Props) {
  const [form, setForm] = useState<FormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  // Closing the form with typed input asks first (#156).
  const formInit = useRef<string | null>(null);
  const formOpen = form !== null;
  useEffect(() => { formInit.current = formOpen ? JSON.stringify(form) : null; }, [formOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<CustomPrompt | null>(null);

  useEffect(() => { setFormError(null); }, [form?.id]);

  const groups = Array.from(new Set(prompts.map(p => p.name.toLowerCase())));
  const overwritten = app.builtin.some(b => b.customized);
  const assignedName = assignment?.prompt_name?.toLowerCase();
  const options = groups.map(g => prompts.find(p => p.name.toLowerCase() === g)!);
  const selected = assignedName ? options.find(o => o.name.toLowerCase() === assignedName) : undefined;

  const openNew = (body = '', language: PromptLanguage = null, name = '') => {
    setFormError(null);
    setForm({ name, language, model_hint: '', description: '', body });
  };
  const openEdit = (p: CustomPrompt) => {
    setFormError(null);
    setForm({ id: p.id, name: p.name, language: p.language, model_hint: p.model_hint ?? '', description: p.description ?? '', body: p.body });
  };

  const formClose = useDialogClose({
    dirty: form !== null && formInit.current !== null && JSON.stringify(form) !== formInit.current,
    onClose: () => setForm(null),
    onSave: () => save(),
    active: formOpen,
  });
  useEscapeClose(() => setConfirmDelete(null), confirmDelete !== null);
  const save = async () => {
    if (!form) return;
    setSaving(true);
    setFormError(null);
    try {
      const payload = { name: form.name, language: form.language, model_hint: form.model_hint || null, description: form.description || null, body: form.body };
      if (form.id) await updateCustomPrompt(form.id, payload);
      else await createCustomPrompt({ ...payload, application: app.key });
      setForm(null);
      await onChanged();
    } catch (e) {
      setFormError(promptErrorMessage(e, 'Could not save the prompt.'));
    } finally {
      setSaving(false);
    }
  };

  const run = async (action: () => Promise<unknown>, fallback: string) => {
    try {
      await action();
      onError(null);
      await onChanged();
    } catch (e) {
      onError(promptErrorMessage(e, fallback));
    }
  };

  const insertPlaceholder = (name: string) =>
    setForm(f => (f ? { ...f, body: `${f.body}${f.body && !f.body.endsWith('\n') ? ' ' : ''}{${name}}` } : f));

  return (
    <div className="rounded-xl border border-apple-gray-200 bg-surface" data-testid={`custom-prompts-${app.key}`}>
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-apple-gray-100">
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium text-apple-gray-900">Custom prompts · {app.label}</div>
          <div className="text-[11px] text-apple-gray-500">
            Usable wherever the <strong>{app.label}</strong> feature appears.
            {app.placeholders.length > 0 && <> Required placeholders: {app.placeholders.map(p => `{${p}}`).join(' ')}</>}
          </div>
        </div>
        <button onClick={() => openNew()} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-primary text-white text-xs font-medium hover:bg-primary-hover">
          <Plus className="w-3.5 h-3.5" /> Add prompt
        </button>
      </div>

      {/* Which prompt this feature uses */}
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-apple-gray-100 text-xs">
        <label htmlFor={`assign-${app.key}`} className="font-medium text-apple-gray-700">Prompt used by {app.label}</label>
        <BxSelect
          id={`assign-${app.key}`}
          value={selected ? String(selected.id) : ''}
          onChange={e => run(() => assignPrompt(app.key, e.target.value ? Number(e.target.value) : null), 'Could not change the assigned prompt.')}
          className="px-2 py-1 rounded-lg border border-apple-gray-300 text-xs bg-surface"
        >
          <option value="">{overwritten ? 'System prompt (overwritten)' : 'System prompt (default)'}</option>
          {options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
        </BxSelect>
        <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${assignment?.source === 'custom' ? 'bg-primary-light text-primary' : 'bg-apple-gray-100 text-apple-gray-600'}`}>
          {assignment?.source === 'custom' ? 'custom' : 'system'}
        </span>
        <span className="text-apple-gray-400">Language variants are chosen automatically; a missing one falls back to the system prompt.</span>
      </div>

      {groups.length === 0 ? (
        <div className="px-4 py-3 text-xs text-apple-gray-500 flex items-center gap-2">
          <Lock className="w-3.5 h-3.5 text-apple-gray-400" /> No custom prompts yet — the system prompt above is used.
        </div>
      ) : (
        <div className="divide-y divide-apple-gray-100">
          {groups.map(g => {
            const variants = prompts.filter(p => p.name.toLowerCase() === g);
            return (
              <div key={g} className="px-4 py-3">
                <div className="text-sm font-medium text-apple-gray-900 mb-1.5">{variants[0].name}</div>
                <div className="space-y-2">
                  {variants.map(p => (
                    <div key={p.id} className="flex items-start gap-3 rounded-lg border border-apple-gray-200 p-2.5">
                      <span className="flex-shrink-0 mt-0.5 inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-apple-blue-50 text-apple-blue-700">
                        <Languages className="w-3 h-3" />{p.language ? p.language.toUpperCase() : 'ANY'}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs text-apple-gray-500 line-clamp-2 whitespace-pre-line">{p.description || p.body}</div>
                        {p.model_hint && <div className="text-[10px] text-apple-gray-400 mt-0.5">model hint: {p.model_hint}</div>}
                      </div>
                      <div className="flex items-center gap-0.5 flex-shrink-0">
                        <button onClick={() => openEdit(p)} className="p-1.5 rounded text-apple-gray-500 hover:bg-apple-gray-100" title="Edit"><Pencil className="w-3.5 h-3.5" /></button>
                        <button onClick={() => run(() => duplicateCustomPrompt(p.id), 'Could not duplicate the prompt.')} className="p-1.5 rounded text-apple-gray-500 hover:bg-apple-gray-100" title="Duplicate"><Copy className="w-3.5 h-3.5" /></button>
                        {(['de', 'en'] as const).filter(l => !variants.some(v => v.language === l)).map(l => (
                          <button key={l} onClick={() => run(() => duplicateCustomPrompt(p.id, { language: l }), 'Could not add the variant.')} className="px-1.5 py-1 rounded text-[10px] font-semibold text-apple-gray-500 hover:bg-apple-gray-100" title={`Add a ${LANGUAGE_LABEL[l]} variant (copy to translate)`}>+{l.toUpperCase()}</button>
                        ))}
                        <button onClick={() => setConfirmDelete(p)} className="p-1.5 rounded text-apple-gray-500 hover:bg-error-light hover:text-error-dark" title="Delete"><Trash2 className="w-3.5 h-3.5" /></button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / edit */}
      {form && (
        <div role="presentation" className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={formClose.requestClose}>
          <div role="presentation" className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl shadow-xl border border-apple-gray-200 p-5" style={{ backgroundColor: 'var(--color-bg-primary)' }} onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-apple-gray-900">{form.id ? 'Edit prompt' : 'New prompt'} · {app.label}</h3>
              <button onClick={formClose.requestClose} className="text-apple-gray-500 hover:text-apple-gray-700"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3 mb-3">
              <label className="col-span-2 text-xs font-medium text-apple-gray-700">Name *
                <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className="mt-1 w-full px-3 py-1.5 rounded-lg border border-apple-gray-300 text-sm" placeholder="e.g. Short executive summary" data-suggest />
              </label>
              <label className="text-xs font-medium text-apple-gray-700">Language
                <BxSelect value={langKey(form.language)} onChange={e => setForm({ ...form, language: e.target.value === 'any' ? null : (e.target.value as PromptLanguage) })} className="mt-1 w-full px-3 py-1.5 rounded-lg border border-apple-gray-300 text-sm">
                  <option value="any">Any language</option>
                  <option value="de">Deutsch</option>
                  <option value="en">English</option>
                </BxSelect>
              </label>
              <label className="text-xs font-medium text-apple-gray-700">Model hint (optional)
                <input value={form.model_hint} onChange={e => setForm({ ...form, model_hint: e.target.value })} className="mt-1 w-full px-3 py-1.5 rounded-lg border border-apple-gray-300 text-sm" placeholder="e.g. llama3.2" data-suggest />
              </label>
              <label className="col-span-2 text-xs font-medium text-apple-gray-700">Description (optional)
                <input value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} className="mt-1 w-full px-3 py-1.5 rounded-lg border border-apple-gray-300 text-sm" placeholder="What is this variant good for?" />
              </label>
            </div>
            <label className="block text-xs font-medium text-apple-gray-700">Prompt *
              <SmartTextarea autoGrow={false} value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} rows={12} className="mt-1 w-full px-3 py-2 rounded-lg border border-apple-gray-300 text-xs font-mono" />
            </label>
            {app.builtin.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-apple-gray-500">
                Start from system prompt:
                {app.builtin.map(b => (
                  <button key={b.field} type="button" onClick={() => setForm(f => (f ? { ...f, body: b.body, language: f.language ?? b.language } : f))} className="px-1.5 py-0.5 rounded bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200">
                    {b.language ? LANGUAGE_LABEL[b.language] : 'Default'}{b.customized ? ' (overwritten)' : ''}
                  </button>
                ))}
              </div>
            )}
            {app.placeholders.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-apple-gray-500">
                Required placeholders (click to insert):
                {app.placeholders.map(p => {
                  const present = form.body.includes(`{${p}}`);
                  return (
                    <button key={p} type="button" onClick={() => insertPlaceholder(p)} className={`px-1.5 py-0.5 rounded font-mono ${present ? 'bg-success-light text-success-dark' : 'bg-warning-light text-warning-dark'}`}>{`{${p}}`}</button>
                  );
                })}
              </div>
            )}
            {formError && <div className="mt-3 p-2.5 rounded-lg text-xs bg-error-light text-error-dark border border-error">{formError}</div>}
            <div className="flex justify-end gap-2 mt-4">
              <button onClick={() => setForm(null)} className="px-3 py-1.5 rounded-lg text-sm text-apple-gray-700 hover:bg-apple-gray-100">Cancel</button>
              <button onClick={save} disabled={saving || !form.name.trim() || !form.body.trim()} className="px-3 py-1.5 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        </div>
      )}

      {formClose.confirming && (
        <UnsavedChangesDialog onSaveAndClose={formClose.saveAndClose} onDiscard={formClose.discard} onKeepEditing={formClose.keepEditing} />
      )}

      {confirmDelete && (
        <div role="presentation" className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={() => setConfirmDelete(null)}>
          <div role="presentation" className="w-full max-w-sm rounded-xl shadow-xl border border-apple-gray-200 p-5" style={{ backgroundColor: 'var(--color-bg-primary)' }} onClick={e => e.stopPropagation()}>
            <h3 className="text-base font-semibold text-apple-gray-900 mb-1">Delete prompt?</h3>
            <p className="text-sm text-apple-gray-600">“{confirmDelete.name}”{confirmDelete.language ? ` (${confirmDelete.language.toUpperCase()})` : ''} will be removed. AI features fall back to the system prompt.</p>
            <div className="flex justify-end gap-2 mt-4">
              <button onClick={() => setConfirmDelete(null)} className="px-3 py-1.5 rounded-lg text-sm text-apple-gray-700 hover:bg-apple-gray-100">Cancel</button>
              <button onClick={() => { const p = confirmDelete; setConfirmDelete(null); run(() => deleteCustomPrompt(p.id), 'Could not delete the prompt.'); }} className="px-3 py-1.5 rounded-lg bg-error text-white text-sm font-medium">Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
