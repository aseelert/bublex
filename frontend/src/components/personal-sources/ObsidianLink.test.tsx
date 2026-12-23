import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { WikiPage as WikiPageData } from '../../services/api';
import ObsidianLink from './ObsidianLink';
import WikiPage from './WikiPage';

const getWikiPage = vi.fn();
const copyText = vi.fn(async (_text: string) => true);
vi.mock('../../utils/clipboard', () => ({ copyText: (t: string) => copyText(t) }));
vi.mock('../../services/api', () => ({
  getWikiPage: (...a: unknown[]) => getWikiPage(...a),
  getWikiPages: async () => ({ pages: [], found: true }),
  getPersonalSources: async () => ({ status: null }),
}));
vi.mock('./usePersonalSourcesEnabled', () => ({ usePersonalSourcesEnabled: () => true }));
vi.mock('./PersonalSourcesLayout', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('./WikiBubble', () => ({ default: ({ page }: { page: WikiPageData | null }) => (page ? <ObsidianLink page={page} /> : null) }));

const NOTE = 'obsidian://open?path=%2Fdocs%2FKnowledge%2Fwiki%2Findex.md';
const page = (known: boolean | null, url: string | null = NOTE): WikiPageData => ({
  slug: 'index', title: 'Index', type: '', markdown: '', backlinks: [], account_id: null,
  obsidian_url: url, obsidian_vault: url && '/docs/Knowledge', obsidian_vault_known: known,
});

describe('ObsidianLink', () => {
  it('opens the page when Obsidian knows the vault, or when that cannot be told', () => {
    for (const known of [true, null]) {
      const { unmount } = render(<ObsidianLink page={page(known)} />);
      expect(screen.getByRole('link', { name: 'Open in Obsidian' }).getAttribute('href')).toBe(NOTE);
      expect(screen.queryByRole('note')).toBeNull();
      unmount();
    }
  });

  it('never offers the link that ends in "Vault not found": it leads to the vault list and names the folder', async () => {
    render(<ObsidianLink page={page(false)} />);
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['obsidian://choose-vault']);
    expect(screen.getByRole('note').textContent).toContain('/docs/Knowledge');
    fireEvent.click(screen.getByRole('button', { name: 'Copy the folder path' }));
    expect(await screen.findByText('Copied')).toBeTruthy();
    expect(copyText).toHaveBeenCalledWith('/docs/Knowledge');
  });

  it('shows nothing for a page outside a vault', () => {
    const { container } = render(<ObsidianLink page={page(null, null)} />);
    expect(container.innerHTML).toBe('');
  });

  it('opens the page after the vault was added, as soon as the window is in front again', async () => {
    getWikiPage.mockResolvedValue(page(false));
    render(<MemoryRouter initialEntries={['/wiki/index']}><Routes><Route path="/wiki/:slug" element={<WikiPage />} /></Routes></MemoryRouter>);
    await screen.findByRole('link', { name: 'Add vault to Obsidian' });
    getWikiPage.mockResolvedValue(page(true));
    act(() => { window.dispatchEvent(new Event('focus')); });
    expect((await screen.findByRole('link', { name: 'Open in Obsidian' })).getAttribute('href')).toBe(NOTE);
  });
});
