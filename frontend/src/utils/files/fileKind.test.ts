import { describe, expect, it } from 'vitest';
import { dateTimeDE, displayName, extensionOf, fileKind, fileStatus, kindLabel } from './fileKind';

describe('fileKind', () => {
  const excel = { filename: 'd91058837bfb43da.xlsx', original_filename: 'Sizing Q4.xlsx', mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  it('shows the uploaded name, not the stored id', () => {
    expect(displayName(excel)).toBe('Sizing Q4.xlsx');
    expect(displayName({ filename: 'abc.pdf', original_filename: null })).toBe('abc.pdf');
  });
  it('knows the kind from the extension or the mime type', () => {
    expect(fileKind(excel)).toBe('sheet');
    expect(fileKind({ filename: 'x', original_filename: 'Deck.pptx' })).toBe('slides');
    expect(fileKind({ filename: 'x', mime_type: 'application/pdf' })).toBe('pdf');
    expect(fileKind({ filename: 'a.png', mime_type: 'image/png' })).toBe('image');
    expect(fileKind({ filename: 'blob', mime_type: 'application/octet-stream' })).toBe('other');
  });
  it('labels with the extension', () => {
    expect(kindLabel(excel)).toBe('XLSX');
    expect(kindLabel({ filename: 'blob', mime_type: 'application/pdf' })).toBe('PDF');
  });
  it('reads extensions safely', () => {
    expect(extensionOf('.hidden')).toBe('');
    expect(extensionOf('a/b/c.tar.gz')).toBe('gz');
    expect(extensionOf('noext')).toBe('');
  });
});

describe('transcripts and status', () => {
  it('shows a transcript as its own kind', () => {
    expect(fileKind({ filename: 'x', original_filename: 'Call.vtt', is_transcript: true })).toBe('transcript');
  });
  it('lists the status chips', () => {
    const chips = fileStatus({ filename: 'a.pdf', extraction_status: 'done', vectorize: true, ai_context: { in_summary: true, reason: 'r' } });
    expect(chips.map((c) => c.label)).toEqual(['Text read', 'In AI search', 'In AI summary']);
    expect(fileStatus({ filename: 'a.png' })).toEqual([]);
  });
  it('formats date and time the German way', () => {
    expect(dateTimeDE('2026-11-30T09:05:00')).toBe('30.11.2026 09:05');
    expect(dateTimeDE(null)).toBe('');
  });
});
