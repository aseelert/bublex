import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersonalSources } from '../../../services/api';
import { MySourcesSection } from './MySourcesSection';
import { requestSettingsTab } from '../../../utils/settings/settingsTabs';

const api = vi.hoisted(() => ({
  getPersonalSources: vi.fn(),
  updatePersonalSources: vi.fn(),
  getPersons: vi.fn(),
  getAccounts: vi.fn(),
  getPlaybooks: vi.fn(),
  getSourcesSchedule: vi.fn(),
  getAccountMatches: vi.fn(),
  runSourcesNow: vi.fn(),
  syncPersonalSources: vi.fn(),
  setMondayToken: vi.fn(),
  testMondayToken: vi.fn(),
  deleteMondayToken: vi.fn(),
}));
vi.mock('../../../services/api', () => api);
vi.mock('../../../services/api/admin.api', () => ({ getFeatureFlags: vi.fn().mockResolvedValue([]), setFeatureFlag: vi.fn() }));

const SOURCES: PersonalSources = {
  enabled: true,
  config: {
    wiki: { enabled: true, path: '~/wiki', plays_file: '', org_chart_file: '' },
    presales_loop: { enabled: true, path: '' },
    bob: { enabled: false, db_file: '' },
    account_map: {},
    owner_person_id: null,
    ask: { team: 'your company', role: 'seller' },
  },
  status: null,
  config_file: '/tmp/settings.json',
};

const openTab = async (name: RegExp) => fireEvent.click(await screen.findByRole('tab', { name }));
// The Sync card's Save, next to Preview (the monday.com token field has its own Save).
const sectionSave = () => within(screen.getByRole('button', { name: /preview/i }).parentElement!).getByRole('button', { name: /^save$/i });

describe('MySourcesSection', () => {
  beforeEach(() => {
    Object.values(api).forEach((f) => f.mockReset());
    api.getPersonalSources.mockResolvedValue(SOURCES);
    api.updatePersonalSources.mockImplementation(async (config) => ({ ...SOURCES, config }));
    api.getPersons.mockResolvedValue([]);
    api.getAccounts.mockResolvedValue([]);
    api.getPlaybooks.mockResolvedValue({ playbooks: [] });
    api.getSourcesSchedule.mockRejectedValue(new Error('off'));
    api.getAccountMatches.mockResolvedValue({ accounts: [], sources: [] });
  });

  it('opens on the overview with one tile per source and a tab for each group', async () => {
    render(<MySourcesSection onMessage={vi.fn()} />);
    expect(await screen.findByTestId('sources-overview')).toBeTruthy();
    expect(screen.getAllByRole('tab').map((t) => t.id)).toEqual(
      ['overview', 'wiki', 'documents', 'trackers', 'playbooks', 'news', 'accounts', 'sync'].map((id) => `my-sources-tab-${id}`),
    );
    expect(screen.getByRole('tab', { name: /^Overview/ }).getAttribute('aria-selected')).toBe('true');
    // only the overview is rendered; the wiki card waits behind its tab
    expect(screen.queryByTestId('wiki-card')).toBeNull();
    fireEvent.click(screen.getByTestId('source-tile-wiki'));
    expect(await screen.findByTestId('wiki-card')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^Wiki/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('sends the team and role with the section save', async () => {
    render(<MySourcesSection onMessage={vi.fn()} />);
    await openTab(/^Playbooks/);
    const team = (await screen.findByLabelText('Your team')) as HTMLInputElement;
    expect(team.value).toBe('your company');
    expect(team.placeholder).toBe('your company');
    expect(screen.getByText(/Used in Ask and playbook prompts/)).toBeTruthy();
    fireEvent.change(team, { target: { value: 'Acme Consulting' } });
    fireEvent.change(screen.getByLabelText('Your role'), { target: { value: 'architect' } });
    await openTab(/^Sync/);
    fireEvent.click(sectionSave());
    await waitFor(() => expect(api.updatePersonalSources).toHaveBeenCalled());
    expect(api.updatePersonalSources.mock.calls[0][0].ask).toEqual({ team: 'Acme Consulting', role: 'architect' });
  });

  it('shows Save under the tabs while a change waits for it, on every tab', async () => {
    render(<MySourcesSection onMessage={vi.fn()} />);
    await openTab(/^Playbooks/);
    expect(screen.queryByTestId('sources-save')).toBeNull();
    fireEvent.change(await screen.findByLabelText('Your role'), { target: { value: 'architect' } });
    expect(screen.getByTestId('sources-save')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^Sync/ }).textContent).toContain('unsaved');
    await openTab(/^News/);
    fireEvent.click(screen.getByTestId('sources-save'));
    await waitFor(() => expect(api.updatePersonalSources).toHaveBeenCalledTimes(1));
    expect(api.updatePersonalSources.mock.calls[0][0].ask).toEqual({ team: 'your company', role: 'architect' });
    await waitFor(() => expect(screen.queryByTestId('sources-save')).toBeNull());
  });

  it('switches to the tab a "Find a setting" request asks for', async () => {
    render(<MySourcesSection onMessage={vi.fn()} />);
    await screen.findByTestId('sources-overview');
    act(() => requestSettingsTab('my-sources', 'news'));
    expect(await screen.findByRole('heading', { name: /News feeds/ })).toBeTruthy();
  });

  it('refetches the account matches after the section is saved', async () => {
    render(<MySourcesSection onMessage={vi.fn()} />);
    await openTab(/^Accounts/);
    await waitFor(() => expect(api.getAccountMatches).toHaveBeenCalledTimes(1));
    await openTab(/^Sync/);
    fireEvent.click(sectionSave());
    await waitFor(() => expect(api.updatePersonalSources).toHaveBeenCalledTimes(1));
    await openTab(/^Accounts/);
    await waitFor(() => expect(api.getAccountMatches).toHaveBeenCalledTimes(2));
  });
});
