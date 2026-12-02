import { describe, expect, it } from 'vitest';
import { citationHref, citationMeta, citationTooltip, stripSourcesSection } from './citations';
import type { ChatCitation } from './citations';

const open: ChatCitation = { note_id: 7, account_id: 3, title: 'Kickoff', account_name: 'Acme', date: '2026-03-02', snippet: 'we agreed on B' };

describe('citationHref', () => {
  it('opens the note in the workspace on its account', () => {
    expect(citationHref(open)).toBe('/?account=3&note=7');
  });
});

describe('stripSourcesSection', () => {
  it('removes the Sources list but keeps the other sections', () => {
    const text = 'Answer text.\n\n##### Sources\n- Kickoff\n- Review\n\n##### Opportunities (from sources)\n- Deal A';
    expect(stripSourcesSection(text)).toBe('Answer text.\n\n##### Opportunities (from sources)\n- Deal A');
  });

  it('leaves text without a Sources heading untouched', () => {
    expect(stripSourcesSection('Just an answer.')).toBe('Just an answer.');
  });

  it('does not treat a heading that merely starts with Sources as the list', () => {
    expect(stripSourcesSection('## Sources of risk\ntext')).toBe('## Sources of risk\ntext');
  });
});

describe('citation text', () => {
  it('shows account only when asked and always the date', () => {
    expect(citationMeta(open, true)).toBe('Acme · 2026-03-02');
    expect(citationMeta(open, false)).toBe('2026-03-02');
    expect(citationMeta({ ...open, date: null, account_name: null }, true)).toBe('');
  });

  it('adds the snippet to the tooltip, but never for sensitive notes', () => {
    expect(citationTooltip(open)).toBe('Kickoff\nwe agreed on B');
    expect(citationTooltip({ ...open, is_sensitive: true })).toBe('Kickoff (sensitive note)');
  });
});
