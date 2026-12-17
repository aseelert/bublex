import { describe, expect, it } from 'vitest';
import { pagesLabel, wikiMatchLabel, wikiTerms } from './wikiHits';

describe('wiki pages on the Search page', () => {
  it('says why a page matched', () => {
    expect(wikiMatchLabel({ match: 'title' })?.text).toBe('Title');
    expect(wikiMatchLabel({ match: 'words' })).toMatchObject({ text: 'Words', tone: 'keyword' });
    expect(wikiMatchLabel({ match: 'some_words' })?.text).toBe('Some words');
    expect(wikiMatchLabel({ match: 'meaning', score: 0.714 })).toMatchObject({ text: 'Meaning 71%', tone: 'meaning' });
    expect(wikiMatchLabel({ match: undefined })).toBeNull();
  });

  it('takes the words to mark from the query', () => {
    expect(wikiTerms('How does Replication work, a b?')).toEqual(['how', 'does', 'replication', 'work']);
    expect(wikiTerms('Größe größe')).toEqual(['größe']);
    expect(wikiTerms('  ')).toEqual([]);
  });

  it('counts pages', () => {
    expect([pagesLabel(1), pagesLabel(4)]).toEqual(['1 page', '4 pages']);
  });
});
