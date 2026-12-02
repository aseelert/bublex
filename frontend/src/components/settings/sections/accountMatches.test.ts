import { describe, expect, it } from 'vitest';
import type { SourceAccount } from '../../../services/api';
import { aliasesToText, applyChanges, choiceOf, matchCounts, textToAliases, visibleRows } from './accountMatches';

const row = (key: string, state: SourceAccount['state'], mapped: number | null = null): SourceAccount =>
  ({ key, title: key, source: 'wiki', mapped, auto: null, state });

describe('account aliases text', () => {
  it('parses lines, ignoring blank lines, spaces and lines without a name', () => {
    const text = '  uc =  umbrella \n\n si = stark ,industries,\nno equals sign\n = orphan\nempty =\nuc = umbrella, uc group';
    expect(textToAliases(text)).toEqual({ uc: ['umbrella', 'uc group'], 'si': ['stark', 'industries'] });
    expect(textToAliases('')).toEqual({});
  });

  it('round-trips', () => {
    const aliases = { uc: ['umbrella'], 'si': ['stark', 'industries'] };
    expect(aliasesToText(aliases)).toBe('uc = umbrella\nsi = stark, industries');
    expect(textToAliases(aliasesToText(aliases))).toEqual(aliases);
    expect(aliasesToText({})).toBe('');
  });
});

describe('account matches', () => {
  it('applies the draft to the full saved map', () => {
    const saved = { acme: 3, globex: 4, old: 9 };
    expect(applyChanges(saved, { acme: -1, globex: null, initech: 7 })).toEqual({ acme: -1, old: 9, initech: 7 });
    expect(saved).toEqual({ acme: 3, globex: 4, old: 9 });
  });

  it('shows the draft choice before the saved one', () => {
    expect(choiceOf(row('a', 'mapped', 3), {})).toBe(3);
    expect(choiceOf(row('a', 'mapped', 3), { a: null })).toBeNull();
    expect(choiceOf(row('a', 'unmatched'), { a: -1 })).toBe(-1);
  });

  it('counts and sorts unmatched first, then by title, with filters', () => {
    const rows = [row('zeta', 'auto'), row('beta', 'unmatched'), row('alpha', 'mapped', 1), row('gamma', 'skipped', -1), row('acme', 'unmatched')];
    expect(matchCounts(rows)).toEqual({ matched: 2, unmatched: 2, skipped: 1 });
    expect(visibleRows(rows, false, '').map((r) => r.key)).toEqual(['acme', 'beta', 'alpha', 'gamma', 'zeta']);
    expect(visibleRows(rows, true, '').map((r) => r.key)).toEqual(['acme', 'beta']);
    expect(visibleRows(rows, false, ' ET').map((r) => r.key)).toEqual(['beta', 'zeta']);
  });
});
