import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../../hooks/useFeatureFlags', () => ({ useFeatureFlags: () => (key: string) => key !== 'personal_sources_monday' }));

import { SettingsNav } from './settingsNav';

afterEach(cleanup);

async function pick(query: string, card: string, leave = true) {
  const onSelect = vi.fn(async () => leave);
  const onMissing = vi.fn();
  const opened = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  render(<MemoryRouter>
    <SettingsNav active="overview" onSelect={onSelect} onMissing={onMissing} linkedInEnabled status={{}} debugExpanded={false}
      setDebugExpanded={() => {}} databasesExpanded={false} setDatabasesExpanded={() => {}} />
    <button data-opens="sc-new-person" onClick={opened}>New person</button>
  </MemoryRouter>);
  const user = userEvent.setup();
  await user.type(screen.getByTestId('settings-nav-search'), query);
  await user.click(screen.getByTestId(`settings-nav-card-${card}`));
  return { onSelect, onMissing, opened };
}

it('names the feature to switch on instead of opening a section without the card', async () => {
  const { onSelect, onMissing } = await pick('monday', 'sc-monday');
  expect(onMissing).toHaveBeenCalledWith('monday.com', { feature: 'personal_sources_monday' });
  expect(onSelect).not.toHaveBeenCalled();
});

it('opens the form of a "New ..." result', async () => {
  const { opened } = await pick('new person', 'sc-new-person');
  await waitFor(() => expect(opened).toHaveBeenCalled());
});

it('does nothing more when the user keeps editing', async () => {
  const { opened, onMissing } = await pick('new person', 'sc-new-person', false);
  await new Promise((r) => setTimeout(r, 200));
  expect(opened).not.toHaveBeenCalled();
  expect(onMissing).not.toHaveBeenCalled();
});
