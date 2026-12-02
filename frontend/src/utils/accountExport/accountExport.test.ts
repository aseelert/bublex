// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AccountImportPreview, AccountImportResult } from '../../types';
import { isBundleName } from './files';
import {
  ALL_SECTIONS,
  PRESETS,
  accountNameFromFile,
  alreadyImportedNotice,
  applyPreset,
  buildExportRequest,
  buildImportOptions,
  checkPassphrase,
  defaultImportSections,
  describeMatchSummary,
  describeResult,
  fallbackExportName,
  hasEncryptedMagic,
  initialExportForm,
  initialImportForm,
  isEncryptLocked,
  isSectionSelectable,
  looksEncrypted,
  matchingPreset,
  messageFromErrorBody,
  needsReimportChoice,
  normalizeSections,
  parseContentDisposition,
  passphraseProblem,
  previewRows,
  redactedNotice,
  setEncrypt,
  setIncludeSensitive,
  setSections,
  summarizeMatches,
  summarizePreview,
  toggleSection,
  validateExport,
  validateImport,
} from './index';

const preview = (over: Partial<AccountImportPreview> = {}): AccountImportPreview => ({
  bundle: {
    bundle_id: 'b1',
    schema_version: 1,
    exported_at: '2026-10-01T10:00:00',
    source: 'Bublex',
    account_name: 'Demo Account',
    sections: ['notes', 'activities', 'people'],
    already_imported: [],
  },
  target: { mode: 'merge', account_id: 3, account_name: 'Demo Account' },
  sections: {
    notes: { total: 10, new: 7, existing: 3, redacted: 2 },
    activities: { total: 4, new: 4, existing: 0, redacted: 0 },
    people: { total: 2, new: 1, existing: 1, redacted: 0 },
  },
  people: [],
  customers: [],
  warnings: [],
  blockers: [],
  ...over,
});

describe('section rules', () => {
  it('turns attachments, history and links off when notes is off', () => {
    expect(normalizeSections(['attachments', 'note_versions', 'note_links', 'activities'])).toEqual(['activities']);
    expect(normalizeSections(['notes', 'attachments'])).toEqual(['notes', 'attachments']);
  });

  it('drops unknown names and duplicates and keeps the display order', () => {
    expect(normalizeSections(['tags', 'notes', 'tags', 'bogus'])).toEqual(['notes', 'tags']);
  });

  it('unticking notes removes its dependents, and they cannot be ticked without notes', () => {
    const all = [...ALL_SECTIONS];
    const without = toggleSection(all, 'notes', false);
    expect(without).not.toContain('attachments');
    expect(without).not.toContain('note_versions');
    expect(without).not.toContain('note_links');
    expect(without).toContain('activities');
    expect(isSectionSelectable('attachments', without)).toBe(false);
    expect(toggleSection(without, 'attachments', true)).toEqual(without);
    expect(toggleSection(without, 'notes', true)).toContain('notes');
  });

  it('presets are consistent and recognised again', () => {
    for (const preset of PRESETS) {
      expect(normalizeSections(preset.sections)).toEqual(preset.sections);
      expect(matchingPreset(preset.sections)).toBe(preset.id);
    }
    expect(applyPreset('everything')).toEqual([...ALL_SECTIONS]);
    expect(applyPreset('notes_without_people')).not.toContain('people');
    expect(applyPreset('notes_without_people')).not.toContain('customers');
    expect(applyPreset('notes_only')).toContain('notes');
    expect(applyPreset('customer_data')).toEqual(['opportunities', 'customers'].sort((a, b) => ALL_SECTIONS.indexOf(a as never) - ALL_SECTIONS.indexOf(b as never)));
    expect(matchingPreset(['notes'])).toBeNull();
  });
});

describe('export form', () => {
  it('starts with everything, no sensitive notes and no encryption', () => {
    const form = initialExportForm();
    expect(form.sections).toEqual([...ALL_SECTIONS]);
    expect(form.includeSensitive).toBe(false);
    expect(form.encrypt).toBe(false);
    expect(validateExport(form).ok).toBe(true);
  });

  it('sensitive notes force encryption on and keep it locked', () => {
    let form = setIncludeSensitive(initialExportForm(), true);
    expect(form.encrypt).toBe(true);
    expect(isEncryptLocked(form)).toBe(true);
    form = setEncrypt(form, false);
    expect(form.encrypt).toBe(true);
    form = setIncludeSensitive(form, false);
    expect(setEncrypt(form, false).encrypt).toBe(false);
  });

  it('sensitive notes switch off when notes are not exported', () => {
    const form = setSections(setIncludeSensitive(initialExportForm(), true), applyPreset('customer_data'));
    expect(form.includeSensitive).toBe(false);
  });

  it('needs a passphrase of 8 characters that matches its confirmation', () => {
    expect(checkPassphrase('', '').ok).toBe(false);
    expect(checkPassphrase('short', 'short').ok).toBe(false);
    expect(checkPassphrase('long enough', 'different').ok).toBe(false);
    expect(checkPassphrase('12345678', '12345678').ok).toBe(true);
  });

  it('validation reports sensitive without encryption and bad passphrases', () => {
    const base = initialExportForm();
    expect(validateExport({ ...base, includeSensitive: true, encrypt: false }).ok).toBe(false);
    const encrypted = setEncrypt(base, true);
    expect(validateExport(encrypted).errors.length).toBeGreaterThan(0);
    expect(validateExport({ ...encrypted, passphrase: 'correct horse', passphraseConfirm: 'correct horse' }).ok).toBe(true);
  });

  it('validates the attachment size limit only when attachments are exported', () => {
    const base = initialExportForm();
    expect(validateExport({ ...base, maxAttachmentMb: 0 }).ok).toBe(false);
    expect(validateExport({ ...base, maxAttachmentMb: 1.5 }).ok).toBe(false);
    expect(validateExport({ ...base, sections: ['notes'], maxAttachmentMb: 0 }).ok).toBe(true);
  });

  it('builds the request body and sends the passphrase only when encrypting', () => {
    const plain = buildExportRequest(initialExportForm());
    expect(plain).toMatchObject({ include_sensitive: false, include_attachments: true, max_attachment_mb: 25, encrypt: false, passphrase: null });
    const form = setIncludeSensitive(initialExportForm(), true);
    const body = buildExportRequest({ ...form, passphrase: 'correct horse', passphraseConfirm: 'correct horse' });
    expect(body).toMatchObject({ include_sensitive: true, encrypt: true, passphrase: 'correct horse' });
    const noAttachments = buildExportRequest(setSections(initialExportForm(), ['notes']));
    expect(noAttachments.include_attachments).toBe(false);
  });
});

describe('import options and validation', () => {
  it('builds options; a new account has no target', () => {
    const merge = buildImportOptions({ ...initialImportForm(5), sections: ['notes', 'attachments'] });
    expect(merge).toMatchObject({ mode: 'merge', target_account_id: 5, people: 'match_or_create', customers: 'match_or_create', allow_reimport: false });
    expect(merge.sections).toEqual(['notes', 'attachments']);
    expect(buildImportOptions({ ...initialImportForm(5), mode: 'new' }).target_account_id).toBeNull();
  });

  it('defaults to every section present in the file', () => {
    expect(defaultImportSections(preview())).toEqual(['notes', 'activities', 'people']);
    expect(defaultImportSections(preview({ bundle: { ...preview().bundle, sections: [] } }))).toEqual(['notes', 'activities', 'people']);
  });

  it('blocks the import on missing preview, target, selection, blockers and unconfirmed replace', () => {
    const form = initialImportForm(3);
    expect(validateImport(form, null).canImport).toBe(false);
    expect(validateImport(form, preview()).canImport).toBe(true);
    expect(validateImport(initialImportForm(null), preview()).canImport).toBe(false);
    expect(validateImport({ ...initialImportForm(null), mode: 'new' }, preview()).canImport).toBe(true);
    expect(validateImport({ ...form, sections: [] }, preview()).canImport).toBe(false);
    expect(validateImport(form, preview({ blockers: ['Newer file format'] })).reasons).toContain('Newer file format');
    expect(validateImport({ ...form, mode: 'replace' }, preview()).canImport).toBe(false);
    expect(validateImport({ ...form, mode: 'replace', confirmReplace: true }, preview()).canImport).toBe(true);
  });
});

describe('preview summaries', () => {
  it('lists the counts per section in display order', () => {
    const rows = previewRows(preview());
    expect(rows.map((r) => r.section)).toEqual(['notes', 'activities', 'people']);
    expect(rows[0]).toMatchObject({ label: 'Notes', total: 10, isNew: 7, existing: 3, redacted: 2 });
  });

  it('says how many sensitive notes are not included', () => {
    expect(redactedNotice(preview())).toBe('2 sensitive notes not included');
    expect(redactedNotice(preview({ sections: { notes: { total: 1, new: 1, existing: 0, redacted: 1 } } }))).toBe('1 sensitive note not included');
    expect(redactedNotice(preview({ sections: { notes: { total: 1, new: 1, existing: 0, redacted: 0 } } }))).toBeNull();
  });

  it('summarises only the selected sections', () => {
    expect(summarizePreview(preview(), ['notes', 'activities', 'people'])).toBe('12 items would be added, 4 already there.');
    expect(summarizePreview(preview(), ['activities'])).toBe('4 items would be added.');
    expect(summarizePreview(preview(), [])).toBe('Nothing selected.');
    const again = preview({ sections: { notes: { total: 3, new: 0, existing: 3, redacted: 0 } }, bundle: { ...preview().bundle, sections: ['notes'] } });
    expect(summarizePreview(again, ['notes'])).toContain('Nothing new would be added');
  });

  it('counts matches, creations and skips', () => {
    const summary = summarizeMatches([{ action: 'match' }, { action: 'match' }, { action: 'create' }, { action: 'skip' }]);
    expect(summary).toEqual({ matched: 2, create: 1, skip: 1 });
    expect(describeMatchSummary(summary)).toBe('2 matched, 1 will be created, 1 skipped');
    expect(describeMatchSummary({ matched: 0, create: 0, skip: 0 })).toBe('none');
  });

  it('flags a file that was imported before', () => {
    expect(alreadyImportedNotice(preview().bundle)).toBeNull();
    expect(needsReimportChoice(preview().bundle)).toBe(false);
    const bundle = {
      ...preview().bundle,
      already_imported: [
        { imported_at: '2026-10-05T09:00:00', mode: 'merge', account_id: 3 },
        { imported_at: '2026-10-12T09:00:00', mode: 'new', account_id: 9 },
      ],
    };
    const notice = alreadyImportedNotice(bundle) ?? '';
    expect(notice).toContain('already imported on');
    expect(notice).toContain('(new)');
    expect(notice).toContain('2 times');
    expect(needsReimportChoice(bundle)).toBe(true);
  });
});

describe('result description', () => {
  const result = (over: Partial<AccountImportResult> = {}): AccountImportResult => ({
    import_id: 1,
    account_id: 3,
    account_name: 'Demo Account',
    mode: 'merge',
    created: { activities: 2, notes: 5 },
    skipped_existing: { notes: 1 },
    archived_by_replace: {},
    warnings: [],
    reindex_queued: 5,
    audit_note_id: 77,
    ...over,
  });

  it('counts created and already-there items in display order', () => {
    const d = describeResult(result());
    expect(d.lines.map((l) => [l.label, l.created, l.skipped])).toEqual([
      ['Notes', 5, 1],
      ['Activities', 2, 0],
    ]);
    expect(d.createdTotal).toBe(7);
    expect(d.headline).toBe('File merged into "Demo Account". 7 items added, 1 already there.');
    expect(d.notes).toContain('5 notes will be added to the search index in the background.');
  });

  it('says so when a second import adds nothing', () => {
    const d = describeResult(result({ created: {}, skipped_existing: { notes: 5 }, reindex_queued: 0 }));
    expect(d.headline).toContain('Everything was already there');
  });

  it('reports what replace archived and passes warnings on', () => {
    const d = describeResult(result({ mode: 'replace', archived_by_replace: { notes: 4, opportunities: 0 }, warnings: ['One file was too large'] }));
    expect(d.archived).toEqual([{ label: 'Notes', count: 4 }]);
    expect(d.notes).toContain('One file was too large');
  });
});

describe('files and errors', () => {
  it('detects encrypted files by name or magic bytes', () => {
    const magic = new TextEncoder().encode('SYNACENC\u0001data');
    expect(hasEncryptedMagic(magic)).toBe(true);
    expect(hasEncryptedMagic(new TextEncoder().encode('SYNBKENC'))).toBe(false);
    expect(hasEncryptedMagic(new TextEncoder().encode('{"a"'))).toBe(false);
    expect(looksEncrypted('Demo_2026-10-14.bublex-account.enc')).toBe(true);
    expect(looksEncrypted('renamed.bin', magic)).toBe(true);
    expect(looksEncrypted('Demo_2026-10-14.bublex-account')).toBe(false);
  });

  it('reads the file name from Content-Disposition', () => {
    expect(parseContentDisposition('attachment; filename="Demo_2026-10-14.bublex-account"')).toBe('Demo_2026-10-14.bublex-account');
    expect(parseContentDisposition("attachment; filename=\"fallback.txt\"; filename*=UTF-8''M%C3%BCller_2026-10-14.bublex-account.enc")).toBe(
      'Müller_2026-10-14.bublex-account.enc'
    );
    expect(parseContentDisposition('attachment; filename=plain.bublex-account')).toBe('plain.bublex-account');
    expect(parseContentDisposition('attachment; filename="../../etc/x.bublex-account"')).toBe('x.bublex-account');
    expect(parseContentDisposition(undefined)).toBeNull();
    expect(parseContentDisposition('inline')).toBeNull();
  });

  it('builds a fallback name and a name hint', () => {
    const day = new Date('2026-10-14T12:00:00Z');
    expect(fallbackExportName('Demo Account / EU', false, day)).toBe('Demo_Account_EU_2026-10-14.bublex-account');
    expect(fallbackExportName('Demo', true, day)).toBe('Demo_2026-10-14.bublex-account.enc');
    expect(accountNameFromFile('Demo_Account_2026-10-14.bublex-account.enc')).toBe('Demo Account');
  });

  it('reads error bodies and spots passphrase problems', () => {
    expect(messageFromErrorBody('{"message":"The file is encrypted"}')).toBe('The file is encrypted');
    expect(messageFromErrorBody('{"detail":"Passphrase required"}')).toBe('Passphrase required');
    expect(messageFromErrorBody('{"detail":[{"msg":"field required"}]}')).toBe('field required');
    expect(messageFromErrorBody('')).toBeNull();
    expect(passphraseProblem('This file is encrypted, a passphrase is required', false)).toBe('required');
    expect(passphraseProblem('Could not decrypt the file: wrong passphrase', true)).toBe('wrong');
    expect(passphraseProblem('Not a Bublex account file', false)).toBeNull();
    expect(passphraseProblem(null, false)).toBeNull();
  });
});

describe('legacy synaptik-account files', () => {
  it('are still accepted on import', () => {
    expect(isBundleName('Demo_2026-10-14.synaptik-account')).toBe(true);
    expect(isBundleName('Demo_2026-10-14.synaptik-account.enc')).toBe(true);
    expect(isBundleName('Demo_2026-10-14.bublex-account')).toBe(true);
    expect(looksEncrypted('Demo_2026-10-14.synaptik-account.enc')).toBe(true);
    expect(accountNameFromFile('Demo_Account_2026-10-14.synaptik-account.enc')).toBe('Demo Account');
  });
});
