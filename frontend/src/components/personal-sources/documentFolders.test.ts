import { describe, expect, it } from 'vitest';
import { documentsReportLines, documentsStatusText, foldersToText, missingFolders, textToFolders } from './documentFolders';

describe('document folder lines', () => {
  it('reads "path | account" and "path" lines, skipping blank lines', () => {
    expect(textToFolders('~/Box/Customers\n\n  \n~/OneDrive/Globex | Globex\n')).toEqual([
      { path: '~/Box/Customers' },
      { path: '~/OneDrive/Globex', account: 'Globex' },
    ]);
  });

  it('keeps spaces inside paths and account names', () => {
    expect(textToFolders('  /Users/kim/Box Sync/Acme Motors Docs  |  Acme Motors ')).toEqual([
      { path: '/Users/kim/Box Sync/Acme Motors Docs', account: 'Acme Motors' },
    ]);
  });

  it('treats an empty account as none and skips a line without a path', () => {
    expect(textToFolders('C:\\Users\\kim\\OneDrive\\Customers |\n | Globex')).toEqual([{ path: 'C:\\Users\\kim\\OneDrive\\Customers' }]);
  });

  it('writes folders back as lines', () => {
    const folders = [{ path: '~/Box/Customers' }, { path: '~/OneDrive/Globex', account: 'Globex' }];
    expect(foldersToText(folders)).toBe('~/Box/Customers\n~/OneDrive/Globex | Globex');
    expect(textToFolders(foldersToText(folders))).toEqual(folders);
  });

  it('describes the index status and the missing folders', () => {
    expect(documentsStatusText(undefined)).toBe('no folders');
    expect(documentsStatusText({ folders: 1, found: [true], indexed: 0, updated_at: null })).toBe('not indexed yet: run Sync now');
    expect(documentsStatusText({ folders: 2, found: [true, false], indexed: 12, updated_at: '2026-10-16T08:30:12' })).toBe('12 files indexed · updated 2026-10-16 08:30');
    expect(documentsStatusText({ folders: 1, found: [true], indexed: 12, embedded: 12, updated_at: '2026-10-16T08:30:12' }))
      .toBe('12 files indexed · all searchable by meaning · updated 2026-10-16 08:30');
    expect(documentsStatusText({ folders: 1, found: [true], indexed: 12, embedded: 9, updated_at: '2026-10-16T08:30:12' }))
      .toBe('12 files indexed · 9 searchable by meaning · updated 2026-10-16 08:30');
    expect(missingFolders([{ path: 'a' }, { path: 'b' }], [true, false])).toEqual(['b']);
    expect(missingFolders([{ path: 'a' }])).toEqual([]);
  });

  it('turns the documents sync report into lines', () => {
    expect(documentsReportLines({ files: 10, read: 4, unchanged: 5, cloud_only: 1, too_large: 0, unreadable: 0, no_account: ['Initech'], missing_folders: [] })).toEqual([
      { text: 'Documents: 10 files · 4 read · 5 unchanged · 1 online-only (skipped)', warn: false },
      { text: 'No matching account for: Initech', warn: true },
    ]);
  });
});

describe('documentsReportLines with the search index', () => {
  it('reports passages and embedding problems', () => {
    const lines = documentsReportLines({ files: 3, read: 2, unchanged: 1, cloud_only: 0, too_large: 0, unreadable: 0,
      no_account: [], missing_folders: [], embedded: 2, passages: 14, removed: 1, embed_errors: 1 });
    expect(lines[0].text).toContain('2 added to the search index (14 passages)');
    expect(lines[0].text).toContain('1 removed from the search index');
    expect(lines.some((l) => l.warn && l.text.includes('Ollama'))).toBe(true);
  });
});
