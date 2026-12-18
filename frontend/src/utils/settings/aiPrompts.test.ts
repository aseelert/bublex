// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PROMPTS, filterPrompts, groupOf, groupPrompts, type PromptField } from './aiPrompts';
import { AI_DEFAULT_TAB, AI_TAB_IDS, aiSettingsLink } from './aiSettingsTabs';

const texts = Object.fromEntries(PROMPTS.map((m) => [m.field, `text of ${m.field}`])) as Record<PromptField, string>;
const none = () => false;

describe('AI prompts', () => {
  it('groups the prompts by feature in display order, each prompt once', () => {
    const groups = groupPrompts(PROMPTS);
    expect(groups.map((g) => g.group)).toEqual(['Rewrite', 'Summary', 'Manager Report', 'Title', 'RAG Chat', 'Action-item Summary', 'Classification']);
    expect(groups.flatMap((g) => g.items).length).toBe(PROMPTS.length);
    expect(groupOf('document_summary_prompt')).toBe('Summary');
  });

  it('searches label, group and prompt text', () => {
    expect(filterPrompts(texts, 'german', false, none).map((m) => m.field)).toEqual(['rewrite_prompt_de', 'title_prompt_de']);
    expect(filterPrompts(texts, 'MANAGER report', false, none).length).toBe(2);
    expect(filterPrompts(texts, 'text of classification_prompt', false, none).map((m) => m.field)).toEqual(['classification_prompt']);
    expect(filterPrompts(texts, '', false, none).length).toBe(PROMPTS.length);
    expect(filterPrompts(null, '', false, none)).toEqual([]);
  });

  it('shows only overwritten prompts when asked', () => {
    const edited = (f: PromptField) => f === 'summary_prompt';
    expect(filterPrompts(texts, '', true, edited).map((m) => m.field)).toEqual(['summary_prompt']);
  });
});

describe('AI settings tabs', () => {
  it('links to a tab, the default tab without a parameter', () => {
    expect(AI_TAB_IDS[0]).toBe(AI_DEFAULT_TAB);
    expect(aiSettingsLink()).toBe('/settings?section=ai');
    expect(aiSettingsLink('features')).toBe('/settings?section=ai&tab=features');
  });
});
