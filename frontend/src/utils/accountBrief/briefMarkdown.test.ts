import { describe, expect, it } from 'vitest';
import type { AccountBrief } from '../../services/api/account-brief.api';
import { briefToMarkdown } from './briefMarkdown';

const brief: AccountBrief = {
  account_id: 1, account_name: 'Acme', model: 'x', generated_at: '', cached: false, error: null,
  facts: {
    last_notes: [{ id: 1, title: 'Kickoff', date: '01.12.2026', meeting_type: 'customer', excerpt: 'Ziele besprochen' }],
    activities: { overdue: 1, we_owe: [{ id: 1, title: 'Angebot', due: '02.12.2026', overdue: true, who: ['Pat'] }], they_owe: [] },
    pipeline: { open: [{ id: 1, title: 'Deal', stage: 'propose', amount: 1000, currency: 'EUR', last_checked: null, stale: true }], open_total: { EUR: 1000 }, stale: [], stale_days: 14 },
    people: { team: [{ name: 'Pat', role: 'Seller' }], customers: [{ name: 'Kim', title: 'CIO' }] },
    plays: [], language: 'German',
  },
  text: { situation: 'Eins. Zwei. Drei.', questions: ['A?', 'B?'], risks: ['R1'] },
};

describe('briefToMarkdown', () => {
  it('writes every section and uses the given (masked) name', () => {
    const md = briefToMarkdown(brief, 'A.');
    expect(md).toContain('# Brief: A.');
    expect(md).not.toContain('Acme');
    expect(md).toContain('## Situation\nEins. Zwei. Drei.');
    expect(md).toContain('- 01.12.2026 Kickoff: Ziele besprochen');
    expect(md).toContain('- Angebot (02.12.2026, overdue, Pat)');
    expect(md).toContain('## They owe\n- none');
    expect(md).toContain('- Deal [propose] · EUR 1.000 · stale');
    expect(md).toContain('- Kim, CIO (customer)');
    expect(md).toContain('1. A?\n2. B?');
    expect(md).toContain('## Watch-outs\n- R1');
  });
  it('omits model sections when the model failed', () => {
    const md = briefToMarkdown({ ...brief, text: null, error: 'down' });
    expect(md).not.toContain('## Situation');
    expect(md).not.toContain('Questions to ask');
  });
});
