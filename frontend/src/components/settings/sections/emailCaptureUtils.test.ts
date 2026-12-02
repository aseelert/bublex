import { describe, expect, it } from 'vitest';
import { describeAttachment, describeWatcherRun, isEmlFile } from './emailCaptureUtils';

describe('describeWatcherRun', () => {
  it('summarises the counts', () => {
    expect(describeWatcherRun({ imported: 2, duplicates: 1, failed: 1, suggestions: 0, items: [] })).toBe('2 imported, 1 duplicate skipped, 1 failed');
  });
  it('says so when nothing happened', () => {
    expect(describeWatcherRun({ imported: 0, duplicates: 0, failed: 0, suggestions: 0, items: [] })).toBe('No new e-mails in the folder.');
    expect(describeWatcherRun({ imported: 0, duplicates: 0, failed: 0, suggestions: 0, activities: 3, items: [] })).toBe('3 activities imported');
  });
  it('passes on the reason when the run did not happen', () => {
    expect(describeWatcherRun({ ran: false, reason: 'No folder is configured.' })).toBe('No folder is configured.');
  });
  it('mentions files left for the next run', () => {
    expect(describeWatcherRun({ imported: 50, duplicates: 0, failed: 0, suggestions: 0, remaining: 7, items: [] })).toContain('7 left for the next run');
  });
});

describe('describeAttachment', () => {
  it('shows the size of accepted files', () => {
    expect(describeAttachment({ filename: 'a.pdf', content_type: 'application/pdf', size_bytes: 12 * 1024, accepted: true, reason: null })).toBe('a.pdf (12 KB)');
    expect(describeAttachment({ filename: 'b.pdf', content_type: 'application/pdf', size_bytes: 3 * 1024 * 1024, accepted: true, reason: null })).toBe('b.pdf (3.0 MB)');
  });
  it('shows why a file is not stored', () => {
    expect(describeAttachment({ filename: 'x.exe', content_type: 'x', size_bytes: 1, accepted: false, reason: "file type '.exe' is not allowed" })).toBe("x.exe: file type '.exe' is not allowed");
  });
});

describe('isEmlFile', () => {
  it('matches .eml case-insensitively', () => {
    expect(isEmlFile('Mail.EML')).toBe(true);
    expect(isEmlFile('mail.txt')).toBe(false);
  });
});
