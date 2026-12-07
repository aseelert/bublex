import { describe, expect, it } from 'vitest';
import { isInternalHref } from './MdLink';

describe('isInternalHref', () => {
  it('treats app paths as internal', () => {
    expect(isInternalHref('/notes/144')).toBe(true);
    expect(isInternalHref('/accounts/1')).toBe(true);
  });
  it('treats outside addresses as external', () => {
    expect(isInternalHref('https://example.com/notes/1')).toBe(false);
    expect(isInternalHref('//example.com')).toBe(false);
    expect(isInternalHref('mailto:a@b.de')).toBe(false);
    expect(isInternalHref(undefined)).toBe(false);
  });
});
