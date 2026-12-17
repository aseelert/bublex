import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WikiFolderCheck, { linksFound } from './WikiFolderCheck';
import type { WikiCheck } from '../../services/api';

const getWikiCheck = vi.fn();
vi.mock('../../services/api', () => ({ getWikiCheck: () => getWikiCheck() }));

const REPORT: WikiCheck = {
  found: true, pages: 232, folders: [{ name: 'wiki', pages: 232, extra: false, kind: 'knowledge' }],
  types: [{ type: 'answer', pages: 109 }, { type: 'feature', pages: 87 }],
  account_pages: 0, people_pages: 0, for_one_account: 0, for_every_account: 232, meta_pages: 3,
  links: { total: 1502, found: 1500, missing: 2, files: 3, examples: [{ link: 'features/Missing', times: 2, page: 'guide/index', page_title: 'Guide' }] },
  same_name: { names: 1, pages: 2, examples: [{ name: 'index', pages: ['index', 'guide/index'] }] },
  unread: [], unread_count: 0, without_type: 3,
  properties: [{ name: 'type', pages: 229, used: true }, { name: 'products', pages: 219, used: false }],
  notes: ['No account pages: a sync adds no notes, contacts or activities. That is right for a knowledge wiki.'],
};

const show = (paths: string, saving = false) =>
  render(<MemoryRouter><WikiFolderCheck paths={paths} saving={saving} buttonClass="btn" /></MemoryRouter>);

describe('linksFound', () => {
  it('says how many links lead to a page and never rounds up to 100 %', () => {
    expect(linksFound({ total: 1502, found: 1500, missing: 2, files: 0, examples: [] })).toBe('1,500 of 1,502 (99 %)');
    expect(linksFound({ total: 0, found: 0, missing: 0, files: 0, examples: [] })).toBe('no links');
  });
});

describe('WikiFolderCheck', () => {
  beforeEach(() => { getWikiCheck.mockReset(); });

  it('shows the example and no check while no folder is chosen', () => {
    show('');
    expect(screen.getByTestId('wiki-example')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Check folder/ })).toBeDisabled();
    expect(getWikiCheck).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /What a wiki folder looks like/ }));
    expect(screen.queryByTestId('wiki-example')).not.toBeInTheDocument();
  });

  it('checks a chosen folder by itself and shows numbers, notes and details', async () => {
    getWikiCheck.mockResolvedValue(REPORT);
    show('~/Knowledge/wiki');
    await waitFor(() => expect(screen.getByTestId('wiki-check-report')).toBeInTheDocument());
    expect(getWikiCheck).toHaveBeenCalledTimes(1);
    expect(screen.getByText('1,500 of 1,502 (99 %)')).toBeInTheDocument();
    expect(screen.getByText(/knowledge folder/)).toBeInTheDocument();
    expect(screen.getByText(/right for a knowledge wiki/)).toBeInTheDocument();
    expect(screen.queryByTestId('wiki-example')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Details/ }));
    expect(screen.getByText('features/Missing')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Guide' })).toHaveAttribute('href', '/wiki/guide%2Findex');
    expect(screen.getByText(/type · 229 · read/)).toBeInTheDocument();
  });

  it('waits while the folder is still being saved, then says why nothing was read', async () => {
    getWikiCheck.mockResolvedValue({ found: false, reason: 'No markdown pages (.md files) were found in the wiki folder.' });
    const view = show('~/Empty', true);
    await new Promise((r) => setTimeout(r, 400));
    expect(getWikiCheck).not.toHaveBeenCalled();
    view.rerender(<MemoryRouter><WikiFolderCheck paths="~/Empty" saving={false} buttonClass="btn" /></MemoryRouter>);
    await waitFor(() => expect(screen.getByTestId('wiki-check-empty')).toHaveTextContent('No markdown pages'));
  });
});
