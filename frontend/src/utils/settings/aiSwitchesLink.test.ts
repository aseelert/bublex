import { describe, expect, it } from 'vitest';
import { AI_SWITCHES_CARD_ID, AI_SWITCH_KEYS, aiSwitchesLink, firstSentence, isAiSwitchesTarget } from './aiSwitchesLink';
import { SETTINGS_CARDS, searchCards } from '../../components/settings/settingsSearch';
import { parseFeaturesTarget } from './featuresLink';

describe('aiSwitchesLink', () => {
  it('builds the link to the card "AI on or off" on Settings → AI', () => {
    expect(aiSwitchesLink()).toBe('/settings?section=ai&anchor=ai-switches');
  });
  it('round-trips through the parser', () => {
    expect(isAiSwitchesTarget(aiSwitchesLink().replace('/settings', ''))).toBe(true);
    expect(isAiSwitchesTarget('?anchor=ai-switches&section=ai')).toBe(true);
  });
  it('ignores plain AI links, other anchors and other sections', () => {
    expect(isAiSwitchesTarget('?section=ai')).toBe(false);
    expect(isAiSwitchesTarget('?section=admin&anchor=ai-switches')).toBe(false);
    expect(isAiSwitchesTarget('?section=ai&anchor=features')).toBe(false);
    expect(isAiSwitchesTarget('')).toBe(false);
  });
  it('is not mistaken for the Admin Features link', () => {
    expect(parseFeaturesTarget(aiSwitchesLink().replace('/settings', ''))).toBeNull();
  });
  it('shows the three AI switches, AI first', () => {
    expect([...AI_SWITCH_KEYS]).toEqual(['ai', 'vector_store', 'ai_external_features']);
  });
  it('is in "Find a setting" under AI', () => {
    const card = SETTINGS_CARDS.find((c) => c.id === AI_SWITCHES_CARD_ID);
    expect(card?.section).toBe('ai');
    expect(searchCards('ai on or off').some((c) => c.id === AI_SWITCHES_CARD_ID)).toBe(true);
    expect(searchCards('vector store').some((c) => c.id === AI_SWITCHES_CARD_ID)).toBe(true);
  });
});

describe('firstSentence', () => {
  it('keeps the first sentence of a feature description', () => {
    expect(firstSentence('One switch for every AI function: off, nothing is sent to Ollama or to an outside model. It covers summaries.'))
      .toBe('One switch for every AI function: off, nothing is sent to Ollama or to an outside model.');
  });
  it('does not cut at "..." or a closing bracket inside the sentence', () => {
    const text = 'Let each AI feature (summaries, rewrite, ...) run on Claude instead of the local Ollama (Settings → AI). The note text is sent.';
    expect(firstSentence(text)).toBe('Let each AI feature (summaries, rewrite, ...) run on Claude instead of the local Ollama (Settings → AI).');
  });
  it('returns a text of one sentence as it is', () => {
    expect(firstSentence('  Only one.  ')).toBe('Only one.');
  });
});

describe('the dependent switches on the card', () => {
  it('say they have no effect while AI is off', async () => {
    const { aiSwitchHint } = await import('../../components/settings/sections/AiSwitchesCard');
    expect(aiSwitchHint('ai', false)).toBeNull();
    expect(aiSwitchHint('vector_store', true)).toBeNull();
    expect(aiSwitchHint('vector_store', false)).toMatch(/no effect while AI is off/i);
    expect(aiSwitchHint('ai_external_features', false)).toMatch(/no effect while AI is off/i);
  });
});
