import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import MarkdownView from './MarkdownView';

const html = (md: string) => render(<MarkdownView>{md}</MarkdownView>).container.innerHTML;

describe('MarkdownView sanitizing', () => {
  it('removes event handlers from images', () => {
    const out = html('<img src="https://example.com/a.png" onerror="alert(1)">');
    expect(out).toContain('<img');
    expect(out).not.toContain('onerror');
  });

  it('drops script, iframe and style elements', () => {
    const out = html('a<script>alert(1)</script><iframe src="https://evil.example"></iframe><style>body{display:none}</style>b');
    expect(out).not.toMatch(/<script|<iframe|<style/i);
  });

  it('neutralises javascript: links and images', () => {
    const out = html('[x](javascript:alert(1)) <a href="javascript:alert(2)">y</a> <img src="javascript:alert(3)">');
    expect(out).not.toContain('javascript:');
  });

  it('removes inline style attributes and unknown classes', () => {
    const out = html('<span style="position:fixed" class="evil">t</span>');
    expect(out).not.toContain('style=');
    expect(out).not.toContain('evil');
  });
});

describe('MarkdownView legitimate content', () => {
  it('keeps product pills, date, e-mail and blur classes', () => {
    const out = html(
      '<span class="product-highlight">Acme</span> <span class="product-highlight-competitor">Rival</span> <span class="date-highlight">30.06.2027</span> <span class="email-highlight">a@b.example</span> <span class="blur-sm select-none">Acme Retail</span>'
    );
    expect(out).toContain('class="product-highlight"');
    expect(out).toContain('class="product-highlight-competitor"');
    expect(out).toContain('class="date-highlight"');
    expect(out).toContain('class="email-highlight"');
    expect(out).toContain('class="blur-sm select-none"');
    expect(html('<span class="product-highlight has-wiki evil">Stream Hub</span>')).toContain('class="product-highlight has-wiki"');
    expect(out).toContain('30.06.2027');
  });

  it('keeps tables, task lists, code and highlight links', () => {
    const out = html(
      '| A | B |\n|---|---|\n| 1 | 2 |\n\n- [x] done\n- [ ] open\n\n`code`\n\n<a href="https://example.com" target="_blank" rel="noopener noreferrer" class="link-highlight">https://example.com</a>'
    );
    expect(out).toContain('<table>');
    expect(out).toContain('type="checkbox"');
    expect(out).toContain('<code>code</code>');
    expect(out).toContain('class="link-highlight"');
    expect(out).toContain('href="https://example.com"');
    expect(out).toContain('target="_blank"');
  });

  it('keeps https images and mailto links', () => {
    const out = html('![a](https://example.com/a.png) <img src="data:image/png;base64,AAAA" alt="b"> [m](mailto:a@b.example)');
    expect(out).toContain('src="https://example.com/a.png"');
    // react-markdown's own URL transform already dropped data: sources before this change; unchanged.
    expect(out).toContain('href="mailto:a@b.example"');
  });
});
