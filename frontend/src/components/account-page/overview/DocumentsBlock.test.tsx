import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import DocumentsBlock from './DocumentsBlock';

describe('DocumentsBlock', () => {
  it('renders nothing without documents', () => {
    expect(render(<DocumentsBlock documents={{ count: 0, latest: [] }} />).container.innerHTML).toBe('');
    expect(render(<DocumentsBlock />).container.innerHTML).toBe('');
  });

  it('shows the count and at most five latest titles with their date', () => {
    const latest = Array.from({ length: 7 }, (_, i) => ({ title: `Proposal ${i + 1}.pdf`, modified: `2026-10-0${i + 1}T09:00:00`, folder: 'Acme Motors' }));
    render(<DocumentsBlock documents={{ count: 7, latest }} />);
    expect(screen.getByText(/From your documents · 7/)).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByText('Proposal 1.pdf')).toBeTruthy();
    expect(screen.getByText('2026-10-01')).toBeTruthy();
    expect(screen.queryByText('Proposal 6.pdf')).toBeNull();
  });

  it('shows a dash when the date is unknown', () => {
    render(<DocumentsBlock documents={{ count: 1, latest: [{ title: 'Notes.txt', modified: null, folder: null }] }} />);
    expect(screen.getByText('—')).toBeTruthy();
  });
});
