/**
 * The system prompts of Settings → AI → Prompts: which fields exist, how they are grouped by feature,
 * and the search over them. Pure logic, so the tab (AiPromptsTab.tsx) stays small and this can be tested.
 */
import type { AISettings } from '../../services/api';

/** Every editable prompt field of the AI settings. */
export type PromptField = keyof Pick<
  AISettings,
  | 'rewrite_prompt_de'
  | 'rewrite_prompt_en'
  | 'summary_prompt'
  | 'manager_report_prompt'
  | 'title_prompt_de'
  | 'title_prompt_en'
  | 'rag_chat_prompt'
  | 'action_item_summary_prompt'
  | 'classification_prompt'
  | 'document_summary_prompt'
  | 'manager_report_quick_prompts'
>;

export interface PromptMeta {
  field: PromptField;
  label: string;
  description: string;
  /** The AI feature the prompt belongs to: the group (and fold) it is listed in. */
  group: string;
  rows: number;
}

/** Display order; the groups follow the order of their first prompt. */
export const PROMPTS: PromptMeta[] = [
  { field: 'rewrite_prompt_de', label: 'Rewrite Prompt (German)', description: 'Used when cleaning up / rewriting note content in German.', group: 'Rewrite', rows: 8 },
  { field: 'rewrite_prompt_en', label: 'Rewrite Prompt (English)', description: 'Used when cleaning up / rewriting note content in English.', group: 'Rewrite', rows: 8 },
  { field: 'summary_prompt', label: 'Summary Prompt', description: 'Template for generating note summaries.', group: 'Summary', rows: 8 },
  { field: 'document_summary_prompt', label: 'Document Summary Prompt', description: 'Per-document digest used when summarizing a note that has document attachments (contracts, transcripts…). Placeholders: {lang_instruction}, {filename}, {content}.', group: 'Summary', rows: 10 },
  { field: 'manager_report_prompt', label: 'Manager Report Prompt', description: 'Template for the account / manager report generation.', group: 'Manager Report', rows: 12 },
  { field: 'manager_report_quick_prompts', label: 'Manager Report Quick Prompts', description: 'Suggested-question buttons shown in the Manager Report chat — one question per line. Use {accounts} for the selected accounts (or all accounts) and {period} for the report dates; no names.', group: 'Manager Report', rows: 5 },
  { field: 'title_prompt_de', label: 'Title Prompt (German)', description: 'Generates a short note title in German.', group: 'Title', rows: 6 },
  { field: 'title_prompt_en', label: 'Title Prompt (English)', description: 'Generates a short note title in English.', group: 'Title', rows: 6 },
  { field: 'rag_chat_prompt', label: 'RAG Chat Prompt', description: 'System prompt for retrieval-augmented chat over notes. Placeholders: {lang_instruction}, {structure}, {context}, {question}.', group: 'RAG Chat', rows: 14 },
  { field: 'action_item_summary_prompt', label: 'Action-item Summary Prompt', description: 'Summarizes open action items into a digest.', group: 'Action-item Summary', rows: 8 },
  { field: 'classification_prompt', label: 'Classification Prompt', description: 'Classifies notes (category / type / sentiment).', group: 'Classification', rows: 8 },
];

/** The prompt fields of a settings response. */
export function promptsOf(s: AISettings): Record<PromptField, string> {
  return Object.fromEntries(PROMPTS.map((m) => [m.field, s[m.field]])) as Record<PromptField, string>;
}

/** The prompts that match a search (label, description, group or text; case-insensitive) and the "overwritten only" filter. */
export function filterPrompts(
  prompts: Record<PromptField, string> | null,
  query: string,
  onlyOverwritten: boolean,
  isOverwritten: (field: PromptField) => boolean,
): PromptMeta[] {
  if (!prompts) return [];
  const q = query.trim().toLowerCase();
  return PROMPTS.filter((m) =>
    (!onlyOverwritten || isOverwritten(m.field)) && (
      !q ||
      m.label.toLowerCase().includes(q) ||
      m.description.toLowerCase().includes(q) ||
      m.group.toLowerCase().includes(q) ||
      (prompts[m.field] || '').toLowerCase().includes(q)));
}

/** Prompts grouped by feature, in display order. */
export function groupPrompts(list: PromptMeta[]): { group: string; items: PromptMeta[] }[] {
  const out: { group: string; items: PromptMeta[] }[] = [];
  for (const m of list) {
    const found = out.find((g) => g.group === m.group);
    if (found) found.items.push(m);
    else out.push({ group: m.group, items: [m] });
  }
  return out;
}

/** The feature group of a prompt field. */
export const groupOf = (field: PromptField): string => PROMPTS.find((m) => m.field === field)?.group ?? '';
