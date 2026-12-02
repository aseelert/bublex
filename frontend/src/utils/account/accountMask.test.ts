import { describe, expect, it } from 'vitest';
import {
  accountInitials,
  buildAccountNameRegex,
  isAccountMaskOn,
  maskAccountNamesInText,
  maskAccountText,
  setAccountMask,
} from './accountMask';

describe('accountInitials', () => {
  it('shortens names the way General Activities becomes GA', () => {
    expect(accountInitials('General Activities')).toBe('GA');
    expect(accountInitials('Acme Motors GmbH')).toBe('AM');
    expect(accountInitials('GLOBEX')).toBe('GL');
    expect(accountInitials('C & A')).toBe('CA');
    expect(accountInitials('')).toBe('?');
  });
});

describe('maskAccountText', () => {
  it('returns the name unchanged while masking is off', () => {
    expect(maskAccountText('Acme Motors', false)).toBe('Acme Motors');
  });
  it('returns the initials while masking is on', () => {
    expect(maskAccountText('Acme Motors', true)).toBe('AM');
  });
  it('keeps the built-in General Activities account readable', () => {
    expect(maskAccountText('General Activities', true)).toBe('General Activities');
  });
});

describe('buildAccountNameRegex', () => {
  it('matches whole words only, case-insensitive', () => {
    const re = buildAccountNameRegex(['SAP', 'Acme Motors'])!;
    expect('Call with sap tomorrow'.match(re)).toEqual(['sap']);
    expect('sapphire notes'.match(re)).toBeNull();
    expect('ACME   motors renewal'.match(re)).toEqual(['ACME   motors']);
  });
  it('prefers the longest name', () => {
    const re = buildAccountNameRegex(['Acme', 'Acme Motors'])!;
    expect('Acme Motors deal'.match(re)).toEqual(['Acme Motors']);
  });
  it('returns null without names', () => {
    expect(buildAccountNameRegex([])).toBeNull();
  });
});

describe('maskAccountNamesInText', () => {
  it('replaces every known name by its initials while masking is on', () => {
    expect(maskAccountNamesInText('Acme Motors: 3 notes, Globex later', ['Acme Motors', 'Globex'], true)).toBe('AM: 3 notes, GL later');
  });
  it('leaves the text alone while masking is off', () => {
    expect(maskAccountNamesInText('Acme Motors', ['Acme Motors'], false)).toBe('Acme Motors');
  });
});

describe('setAccountMask', () => {
  it('switches the app-wide state and the root class', () => {
    setAccountMask(true);
    expect(isAccountMaskOn()).toBe(true);
    expect(document.documentElement.classList.contains('mask-accounts')).toBe(true);
    setAccountMask(false);
    expect(isAccountMaskOn()).toBe(false);
    expect(document.documentElement.classList.contains('mask-accounts')).toBe(false);
  });
});
