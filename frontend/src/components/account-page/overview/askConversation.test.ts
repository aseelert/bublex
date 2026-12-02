import { describe, expect, it } from 'vitest';
import { buildHistory, conversationNote, shorten, type Turn } from './askConversation';

const turn = (question: string, answer?: string, extra: Partial<Turn> = {}): Turn => ({
  id: question,
  question,
  answer: answer === undefined ? undefined : { question, answer, sources: { people: [], play_groups: [], notes: [], contacts: [] } },
  ...extra,
});

describe('askConversation', () => {
  it('leaves failed and pending turns out of the history', () => {
    expect(buildHistory([turn('a?', 'A'), turn('b?', undefined, { error: 'x' }), turn('c?', undefined, { pending: true })]))
      .toEqual([{ question: 'a?', answer: 'A' }]);
  });

  it('shortens long questions at a word boundary', () => {
    expect(shorten('Prepare me to present CDC')).toBe('Prepare me to present CDC');
    expect(shorten('word '.repeat(30))).toMatch(/^(word ){10,}word…$|^word( word)+…$/);
    expect(shorten('word '.repeat(30)).length).toBeLessThanOrEqual(61);
  });

  it('writes Q/answer blocks with the date and only answered turns', () => {
    const n = conversationNote('Acme', [turn('One?', 'First'), turn('Two?', undefined, { error: 'x' }), turn('Three?', 'Third')], '2026-10-17');
    expect(n.title).toBe('Ask · One?');
    expect(n.content).toContain('Conversation about Acme · 2026-10-17');
    expect(n.content).toContain('**Q:** One?\n\nFirst\n\n---\n\n**Q:** Three?\n\nThird');
    expect(n.content).not.toContain('Two?');
  });
});
