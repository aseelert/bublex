import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountMatches } from '../../../services/api';
import AccountMatchesCard from './AccountMatchesCard';

// These tests drive the component through a native <select>; BxSelect's own menu has its own tests (BxSelect.test.tsx).
vi.mock('../../common/BxSelect', async (orig) => ({
  ...(await orig<typeof import('../../common/BxSelect')>()),
  default: (p: import('react').SelectHTMLAttributes<HTMLSelectElement> & { triggerIcon?: unknown }) => {
    const { triggerIcon: _icon, ...rest } = p;
    return <select {...rest} />;
  },
}));


const api = vi.hoisted(() => ({ getAccountMatches: vi.fn(), updatePersonalSources: vi.fn() }));
vi.mock('../../../services/api', () => api);

const MATCHES: AccountMatches = {
  accounts: [{ id: 1, name: 'Acme Motors' }, { id: 2, name: 'Globex' }, { id: 3, name: 'Umbrella' }],
  sources: [
    { key: 'acme', title: 'Acme', source: 'wiki', mapped: null, auto: { id: 1, name: 'Acme Motors' }, state: 'auto' },
    { key: 'UC Group', title: 'UC Group', source: 'presales_loop', mapped: null, auto: null, state: 'unmatched' },
    { key: 'globex-corp', title: 'Globex Corp', source: 'monday', mapped: 2, auto: null, state: 'mapped' },
    { key: 'Initech', title: 'Initech', source: 'wiki', mapped: -1, auto: null, state: 'skipped' },
    { key: 'Bluth', title: 'Bluth', source: 'wiki', mapped: null, auto: null, state: 'unmatched' },
  ],
};

const renderCard = (props: Partial<Parameters<typeof AccountMatchesCard>[0]> = {}) => {
  const onSaved = vi.fn();
  const onMessage = vi.fn();
  render(<AccountMatchesCard savedMap={{ 'globex-corp': 2, Initech: -1, stale: 5 }} aliases={{ uc: ['umbrella'] }} refreshKey={0}
    onSaved={onSaved} onMessage={onMessage} {...props} />);
  return { onSaved, onMessage };
};

const titles = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent?.replace('unmatched', ''));

describe('AccountMatchesCard', () => {
  beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

  it('renders the table sorted unmatched first, with counts and options', async () => {
    api.getAccountMatches.mockResolvedValue(MATCHES);
    renderCard();
    expect(screen.getByRole('status').textContent).toContain('Loading');
    await waitFor(() => expect(screen.getByTestId('match-counts').textContent).toBe('2 matched · 2 unmatched · 1 not synced'));
    expect(titles()).toEqual(['Bluth', 'UC Group', 'Acme', 'Globex Corp', 'Initech']);
    expect(screen.getByText('PreSales Loop')).toBeTruthy();
    const acme = screen.getByLabelText('Bublex account for Acme') as HTMLSelectElement;
    expect(Array.from(acme.options).map((o) => o.text)).toEqual(['Automatic: Acme Motors', 'Acme Motors', 'Globex', 'Umbrella', "Don't sync"]);
    expect(acme.value).toBe('auto');
    expect((screen.getByLabelText('Bublex account for Bluth') as HTMLSelectElement).options[0].text).toBe('Automatic: no match');
    expect((screen.getByLabelText('Bublex account for Globex Corp') as HTMLSelectElement).value).toBe('2');
    expect((screen.getByLabelText('Bublex account for Initech') as HTMLSelectElement).value).toBe('-1');
  });

  it('filters to unmatched and by name', async () => {
    api.getAccountMatches.mockResolvedValue(MATCHES);
    renderCard();
    await screen.findByLabelText('Bublex account for Acme');
    fireEvent.click(screen.getByLabelText('Show only unmatched'));
    expect(titles()).toEqual(['Bluth', 'UC Group']);
    fireEvent.change(screen.getByLabelText('Filter accounts'), { target: { value: 'uc' } });
    expect(titles()).toEqual(['UC Group']);
    fireEvent.change(screen.getByLabelText('Filter accounts'), { target: { value: 'nothing like it' } });
    expect(screen.getByText('No account fits the filter.')).toBeTruthy();
  });

  it("saves the full account_map with Don't sync and a chosen account, then refetches", async () => {
    api.getAccountMatches.mockResolvedValue(MATCHES);
    const saved = { enabled: true, config: { account_map: {}, account_aliases: { uc: ['umbrella'] } }, status: null, config_file: 'x' };
    api.updatePersonalSources.mockResolvedValue(saved);
    const { onSaved, onMessage } = renderCard();
    fireEvent.change(await screen.findByLabelText('Bublex account for Bluth'), { target: { value: '-1' } });
    fireEvent.change(screen.getByLabelText('Bublex account for UC Group'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Bublex account for Globex Corp'), { target: { value: 'auto' } });
    expect(screen.getByText('3 unsaved changes')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /save matches/i }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(api.updatePersonalSources).toHaveBeenCalledWith({
      account_map: { Initech: -1, stale: 5, Bluth: -1, 'UC Group': 3 },
      account_aliases: { uc: ['umbrella'] },
    });
    expect(onMessage).toHaveBeenCalledWith({ type: 'success', text: 'Account matches saved' });
    await waitFor(() => expect(api.getAccountMatches).toHaveBeenCalledTimes(2));
  });

  it('saves the edited aliases', async () => {
    api.getAccountMatches.mockResolvedValue(MATCHES);
    api.updatePersonalSources.mockResolvedValue({ enabled: true, config: { account_map: {} }, status: null, config_file: 'x' });
    renderCard();
    await screen.findByLabelText('Bublex account for Acme');
    fireEvent.click(screen.getByRole('button', { name: /name aliases/i }));
    const box = screen.getByLabelText(/one alias per line/i);
    expect((box as HTMLTextAreaElement).value).toBe('uc = umbrella');
    fireEvent.change(box, { target: { value: 'uc = umbrella\n\n  si =stark, industries  ' } });
    fireEvent.blur(box);
    fireEvent.click(screen.getByRole('button', { name: /save matches/i }));
    await waitFor(() => expect(api.updatePersonalSources).toHaveBeenCalledWith({
      account_map: { 'globex-corp': 2, Initech: -1, stale: 5 },
      account_aliases: { uc: ['umbrella'], 'si': ['stark', 'industries'] },
    }));
  });

  it('explains a 403 and other errors', async () => {
    api.getAccountMatches.mockRejectedValueOnce({ response: { status: 403, data: { detail: 'Forbidden' } } });
    renderCard();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('switched off'));
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows the backend message of a failed call', async () => {
    api.getAccountMatches.mockRejectedValueOnce({ response: { status: 500, data: { detail: 'Wiki folder unreadable' } } });
    renderCard();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Wiki folder unreadable'));
  });

  it('has hints for no sources and no Bublex accounts', async () => {
    api.getAccountMatches.mockResolvedValue({ accounts: [], sources: [] });
    renderCard();
    await waitFor(() => expect(screen.getByText(/No accounts found in your sources yet/)).toBeTruthy());
    expect(screen.getByText(/Accounts are never created from your sources/)).toBeTruthy();
  });

  it('drops an older answer that arrives after a newer one', async () => {
    let resolveOld!: (m: AccountMatches) => void;
    api.getAccountMatches
      .mockReturnValueOnce(new Promise<AccountMatches>((r) => { resolveOld = r; }))
      .mockResolvedValueOnce({ accounts: MATCHES.accounts, sources: [MATCHES.sources[0]] });
    const onSaved = vi.fn();
    const { rerender } = render(<AccountMatchesCard savedMap={{}} aliases={{}} refreshKey={0} onSaved={onSaved} onMessage={vi.fn()} />);
    rerender(<AccountMatchesCard savedMap={{}} aliases={{}} refreshKey={1} onSaved={onSaved} onMessage={vi.fn()} />);
    await screen.findByLabelText('Bublex account for Acme');
    resolveOld(MATCHES);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByLabelText('Bublex account for Bluth')).toBeNull();
  });
});
