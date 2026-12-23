import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SettingsTabPanel, SettingsTabs, useSettingsTab } from './SettingsTabs';
import { clearPendingTabs, requestSettingsTab } from '../../utils/settings/settingsTabs';
import { scrollToCard } from './settingsSearch';

const TABS = ['status', 'features', 'migrations'];

function Bar() {
  const [tab, setTab] = useSettingsTab({ scope: 'admin', tabs: TABS, defaultTab: 'status' });
  return (
    <>
      <SettingsTabs
        label="Admin"
        idPrefix="t"
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'status', label: 'Status' },
          { id: 'features', label: 'Features', count: '30 of 41' },
          { id: 'migrations', label: 'Migrations', count: '1 to check', tone: 'warn' },
        ]}
      />
      <SettingsTabPanel idPrefix="t" active={tab}>panel {tab}</SettingsTabPanel>
    </>
  );
}

const go = (url: string) => window.history.replaceState(null, '', url);

beforeEach(() => go('/settings?section=admin'));
afterEach(() => clearPendingTabs());

describe('SettingsTabs', () => {
  it('renders a tablist with counts, the panel labelled by the active tab', () => {
    render(<Bar />);
    expect(screen.getByRole('tablist', { name: 'Admin' })).toBeTruthy();
    const features = screen.getByRole('tab', { name: /Features/ });
    expect(features.textContent).toContain('30 of 41');
    expect(screen.getByRole('tab', { name: /Migrations/ }).querySelector('.is-warn')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Status' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('t-tab-status');
  });

  it('keeps the active tab in ?tab= and opens it from the URL', () => {
    go('/settings?section=admin&tab=migrations');
    const { unmount } = render(<Bar />);
    expect(screen.getByRole('tabpanel').textContent).toBe('panel migrations');
    fireEvent.click(screen.getByRole('tab', { name: /Features/ }));
    expect(window.location.search).toBe('?section=admin&tab=features');
    unmount(); // another section: the parameter leaves with the bar
    expect(window.location.search).toBe('?section=admin');
  });

  it('keeps its tab when Back is pressed on another page while Settings stays loaded', () => {
    render(<Bar />);
    fireEvent.click(screen.getByRole('tab', { name: /Features/ }));
    go('/activity');
    act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('tabpanel').textContent).toBe('panel features');
  });

  it('keeps its tab when Back lands on a Settings address without a tab', () => {
    render(<Bar />);
    fireEvent.click(screen.getByRole('tab', { name: /Features/ }));
    go('/settings');
    act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('tabpanel').textContent).toBe('panel features');
  });

  it('ignores an unknown ?tab=', () => {
    go('/settings?section=admin&tab=models');
    render(<Bar />);
    expect(screen.getByRole('tabpanel').textContent).toBe('panel status');
  });

  it('moves with the arrow keys, Home and End; only the active tab is a Tab stop', () => {
    render(<Bar />);
    const status = screen.getByRole('tab', { name: 'Status' });
    expect(status.tabIndex).toBe(0);
    expect(screen.getByRole('tab', { name: /Features/ }).tabIndex).toBe(-1);
    fireEvent.keyDown(status, { key: 'ArrowLeft' });
    expect(screen.getByRole('tabpanel').textContent).toBe('panel migrations');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: /Migrations/ }));
    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' });
    expect(screen.getByRole('tabpanel').textContent).toBe('panel status');
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' });
    expect(screen.getByRole('tabpanel').textContent).toBe('panel features');
  });

  it('follows a request while on screen and picks up one made before it loaded', () => {
    render(<Bar />);
    act(() => requestSettingsTab('admin', 'migrations'));
    expect(screen.getByRole('tabpanel').textContent).toBe('panel migrations');
    act(() => requestSettingsTab('ai', 'status')); // another section's bar
    expect(screen.getByRole('tabpanel').textContent).toBe('panel migrations');
  });

  it('"Find a setting" opens the tab of a card in a hidden tab before it scrolls', () => {
    const stop = scrollToCard('sc-migrations'); // the Admin section is still loading
    render(<Bar />);
    expect(screen.getByRole('tabpanel').textContent).toBe('panel migrations');
    stop();
  });
});
