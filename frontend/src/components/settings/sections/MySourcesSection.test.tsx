import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersonalSources } from '../../../services/api';
import { MySourcesSection } from './MySourcesSection';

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

  it('sends the team and role with the section save', async () => {
    render(<MySourcesSection onMessage={vi.fn()} />);
    const team = (await screen.findByLabelText('Your team')) as HTMLInputElement;
    expect(team.value).toBe('your company');
    expect(team.placeholder).toBe('your company');
    expect(screen.getByText(/Used in Ask and playbook prompts/)).toBeTruthy();
    fireEvent.change(team, { target: { value: 'Acme Consulting' } });
    fireEvent.change(screen.getByLabelText('Your role'), { target: { value: 'architect' } });
    fireEvent.click(sectionSave());
    await waitFor(() => expect(api.updatePersonalSources).toHaveBeenCalled());
    expect(api.updatePersonalSources.mock.calls[0][0].ask).toEqual({ team: 'Acme Consulting', role: 'architect' });
  });

  it('refetches the account matches after the section is saved', async () => {
    render(<MySourcesSection onMessage={vi.fn()} />);
    await screen.findByLabelText('Your team');
    await waitFor(() => expect(api.getAccountMatches).toHaveBeenCalledTimes(1));
    fireEvent.click(sectionSave());
    await waitFor(() => expect(api.getAccountMatches).toHaveBeenCalledTimes(2));
  });
});
