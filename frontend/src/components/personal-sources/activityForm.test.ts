import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyDraft, localToday, nextDraft, outcomeLabel, toEntry, validateDraft } from './activityForm';

describe('localToday', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('uses the local date, not the UTC date, just after local midnight', () => {
    // 00:30 on 15 Oct in Berlin (UTC+2) is still 14 Oct in UTC.
    const d = new Date(2026, 9, 15, 0, 30);
    expect(localToday(d)).toBe('2026-10-15');
    if (d.getTimezoneOffset() < 0) expect(d.toISOString().slice(0, 10)).toBe('2026-10-14');
  });

  it('uses the local date just before local midnight', () => {
    expect(localToday(new Date(2026, 9, 14, 23, 59, 59))).toBe('2026-10-14');
  });

  it('pads month and day and defaults to now', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 5, 0, 1));
    expect(localToday()).toBe('2026-01-05');
  });
});

describe('validateDraft', () => {
  const ok = { ...emptyDraft('2026-10-14'), account: 'Acme Motors', title: 'CDC workshop' };

  it('accepts a complete draft', () => expect(validateDraft(ok)).toEqual({}));

  it('needs date YYYY-MM-DD, account and title', () => {
    expect(validateDraft({ ...ok, date: '' }).date).toBeTruthy();
    expect(validateDraft({ ...ok, date: '14.10.2026' }).date).toBeTruthy();
    expect(validateDraft({ ...ok, account: '  ' }).account).toBeTruthy();
    expect(validateDraft({ ...ok, title: '' }).title).toBeTruthy();
  });

  it('checks due: format and not before the date', () => {
    const open = { ...ok, outcome: 'next_step' };
    expect(validateDraft({ ...open, due: '2026-10-13' }).due).toMatch(/before/);
    expect(validateDraft({ ...open, due: '2026-10-14' })).toEqual({});
    expect(validateDraft({ ...open, due: '24/10/2026' }).due).toMatch(/YYYY-MM-DD/);
    // Due is not offered (and not sent) for other outcomes.
    expect(validateDraft({ ...ok, outcome: 'held', due: '2026-10-13' })).toEqual({});
  });
});

describe('toEntry / nextDraft', () => {
  it('trims and leaves out empty optional fields', () => {
    expect(toEntry({ ...emptyDraft('2026-10-14'), account: ' Acme ', title: ' Demo ', type: 'demo', due: '2026-10-20' }))
      .toEqual({ date: '2026-10-14', account: 'Acme', title: 'Demo', type: 'demo', outcome: 'held' });
  });

  it('keeps role, notes, next step and due when given', () => {
    expect(toEntry({ ...emptyDraft('2026-10-14'), account: 'A', title: 'T', outcome: 'next_step', role: 'lead', notes: 'n', next_step: 's', due: '2026-10-20' }))
      .toEqual({ date: '2026-10-14', account: 'A', title: 'T', type: 'discovery', outcome: 'next_step', role: 'lead', notes: 'n', next_step: 's', due: '2026-10-20' });
  });

  it('keeps date, account and type for the next entry', () => {
    const d = { ...emptyDraft('2026-10-14'), account: 'A', title: 'T', type: 'poc', notes: 'n' };
    expect(nextDraft(d)).toMatchObject({ date: '2026-10-14', account: 'A', type: 'poc', title: '', notes: '' });
  });

  it('labels next_step as "next step"', () => expect(outcomeLabel('next_step')).toBe('next step'));
});
