import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MaskedText } from './MaskedText';
import { splitAccountNameSegments } from '../../utils/account/maskAccountNames';
import type { Account } from '../../types';

const accounts = [{ id: 1, name: 'Acme Retail' }, { id: 2, name: 'Acme' }] as unknown as Account[];

describe('splitAccountNameSegments', () => {
  it('returns the text unchanged when masking is off', () => {
    expect(splitAccountNameSegments('Acme Retail call', accounts, false)).toEqual([
      { text: 'Acme Retail call', masked: false },
    ]);
  });

  it('masks account names (longest first, case-insensitive) and e-mails', () => {
    expect(splitAccountNameSegments('Call acme retail: alex@example.com', accounts, true)).toEqual([
      { text: 'Call ', masked: false },
      { text: 'acme retail', masked: true },
      { text: ': ', masked: false },
      { text: 'alex@example.com', masked: true },
    ]);
  });

  it('treats regex characters in names literally', () => {
    const acc = [{ id: 3, name: 'A.B (x)' }] as unknown as Account[];
    expect(splitAccountNameSegments('aXb (x) and A.B (x)', acc, true)).toEqual([
      { text: 'aXb (x) and ', masked: false },
      { text: 'A.B (x)', masked: true },
    ]);
  });
});

describe('MaskedText', () => {
  it('wraps masked parts in the blur span', () => {
    const html = renderToStaticMarkup(<MaskedText text="Hi Acme Retail" accounts={accounts} maskEnabled />);
    expect(html).toBe('Hi <span class="blur-sm select-none">Acme Retail</span>');
  });

  it('renders a malicious title as literal text, no element created', () => {
    const evil = '<img src=x onerror=alert(1)> Acme Retail';
    const html = renderToStaticMarkup(<MaskedText text={evil} accounts={accounts} maskEnabled />);
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; ');
    expect(html).toContain('<span class="blur-sm select-none">Acme Retail</span>');
  });

  it('escapes malicious text when masking is off', () => {
    const html = renderToStaticMarkup(<MaskedText text="<script>x</script>" accounts={[]} maskEnabled={false} />);
    expect(html).toBe('&lt;script&gt;x&lt;/script&gt;');
  });
});
