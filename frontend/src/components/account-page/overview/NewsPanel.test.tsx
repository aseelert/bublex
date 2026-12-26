import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ActiveTabContext } from '../../../contexts/PageTabsContext';
import type { AccountNews } from '../../../services/api';

const { getAccountNews, setFeatureFlag } = vi.hoisted(() => ({ getAccountNews: vi.fn(), setFeatureFlag: vi.fn() }));
vi.mock('../../../services/api', () => ({ getAccountNews }));
vi.mock('../../../services/api/admin.api', () => ({ setFeatureFlag, getFeatureFlags: vi.fn() }));

import NewsPanel from './NewsPanel';
import { useAccountNews } from './useAccountNews';

const off: AccountNews = { enabled: false, account_feeds: 2 };
const none: AccountNews = { enabled: true, account_feeds: 0, customer: [], ibm_and_partners: [] };
const some: AccountNews = {
  enabled: true, account_feeds: 2, ibm_and_partners: [],
  customer: [{ source: 'Acme newsroom', title: 'Acme Retail opens a store', link: 'https://example.org/1', date: null, summary: '', matched: [] }],
};

const panel = (news: AccountNews) => render(<MemoryRouter><NewsPanel accountName="Acme Retail" news={news} busy={false} /></MemoryRouter>);

function Tab() {
  const { news, busy } = useAccountNews(1, true);
  return <NewsPanel accountName="Acme Retail" news={news} busy={busy} />;
}
const page = (active: boolean) => <MemoryRouter><ActiveTabContext.Provider value={active}><Tab /></ActiveTabContext.Provider></MemoryRouter>;

beforeEach(() => { getAccountNews.mockReset(); setFeatureFlag.mockReset(); });

describe('NewsPanel', () => {
  it('names the switch, not the feeds, when feeds are set up but news is off', () => {
    panel(off);
    expect(screen.getByTestId('news-off').textContent).toContain('2 news feeds are set up for this account, but News feeds for accounts is switched off');
    expect(screen.queryByRole('link')).toBeNull();
  });
  it('asks for a feed when news is on and none applies to the account', () => {
    panel(none);
    expect(screen.getByText(/No news feed is set up for this account yet/)).toBeTruthy();
  });
  it('says that nothing matched only when the account has a feed', () => {
    panel({ ...none, account_feeds: 1 });
    expect(screen.getByText(/No matching headlines yet/)).toBeTruthy();
  });
});

describe('useAccountNews', () => {
  it('shows the headlines right after the switch is turned on in the tab', async () => {
    getAccountNews.mockResolvedValueOnce(off).mockResolvedValueOnce(some);
    setFeatureFlag.mockResolvedValue({ key: 'personal_sources_news', enabled: true });
    render(page(true));
    fireEvent.click(await screen.findByRole('button', { name: /Switch on news feeds/ }));
    expect(await screen.findByText('Acme Retail opens a store')).toBeTruthy();
    expect(setFeatureFlag).toHaveBeenCalledWith('personal_sources_news', true);
  });
  it('follows a switch changed in Settings while the page is kept open', async () => {
    getAccountNews.mockResolvedValueOnce(off).mockResolvedValueOnce(some);
    render(page(false));
    await screen.findByTestId('news-off');
    act(() => { window.dispatchEvent(new Event('feature-flags-changed')); });
    expect(await screen.findByText('Acme Retail opens a store')).toBeTruthy();
  });
  it('asks again when the page comes back without headlines, and not when it has some', async () => {
    getAccountNews.mockResolvedValueOnce(none).mockResolvedValue(some);
    const { rerender } = render(page(true));
    await screen.findByText(/No news feed is set up/);
    rerender(page(false));
    rerender(page(true));
    expect(await screen.findByText('Acme Retail opens a store')).toBeTruthy();
    rerender(page(false));
    rerender(page(true));
    await waitFor(() => expect(getAccountNews).toHaveBeenCalledTimes(2));
  });
});
