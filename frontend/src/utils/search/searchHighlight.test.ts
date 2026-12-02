import { describe, expect, it } from 'vitest';
import { escapeHtml, markTerms, searchDate, searchTextHtml } from './searchHighlight';

describe('search highlighting', () => {
  it('escapes note text so it cannot inject markup', () => {
    expect(searchTextHtml('<img src=x onerror=alert(1)> kafka', ['kafka'])).toBe('&lt;img src=x onerror=alert(1)&gt; <mark>kafka</mark>');
    expect(escapeHtml(`"a" & 'b'`)).toBe('&quot;a&quot; &amp; &#39;b&#39;');
  });

  it('marks every matched word case-insensitively, longest first, never inside a tag', () => {
    expect(markTerms('Kafka and kafka-streams', ['kafka'])).toBe('<mark>Kafka</mark> and <mark>kafka</mark>-streams');
    expect(markTerms('<span class="product-highlight">Mark</span> mark', ['mark'])).toBe('<span class="product-highlight"><mark>Mark</mark></span> <mark>mark</mark>');
    expect(markTerms('data platform', ['data', 'data platform'])).toBe('<mark>data platform</mark>');
    expect(markTerms('text', [])).toBe('text');
  });

  it('keeps bold, product pills and German dates', () => {
    const html = searchTextHtml('**Renewal** of Currents Streaming on 30.06.2027', ['renewal'], [
      { id: 1, product_name: 'Currents Streaming', is_competitor: false },
    ]);
    expect(html).toContain('<strong><mark>Renewal</mark></strong>');
    expect(html).toContain('<span class="product-highlight">Currents Streaming</span>');
    expect(html).toContain('<span class="date-highlight">30.06.2027</span>');
  });

  it('shows dates as DD.MM.YYYY', () => {
    expect(searchDate('2027-03-01')).toBe('01.03.2027');
    expect(searchDate('2026-12-02T09:30:00')).toBe('02.12.2026');
    expect(searchDate(null)).toBe('');
    expect(searchDate('nonsense')).toBe('');
  });
});
