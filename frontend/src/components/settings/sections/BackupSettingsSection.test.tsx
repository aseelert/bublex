// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { BackupSettings } from '../../../types';

vi.mock('../../../services/api/backup.api', () => ({ getBackupFolderStatus: () => new Promise(() => {}), verifyBackup: vi.fn() }));
vi.mock('./BackupEncryptionCard', () => ({ BackupEncryptionCard: () => null }));
vi.mock('./AttachmentStorageCard', () => ({ AttachmentStorageCard: () => null }));
import { BackupSettingsSection } from './BackupSettingsSection';

afterEach(cleanup);
const saved = { backup_enabled: true, backup_directory: 'backups', backup_time: '02:00', retention_days: 7 } as BackupSettings;
const section = (settings: BackupSettings, onSave = vi.fn(async () => null as BackupSettings | null)) => (
  <BackupSettingsSection backupSettings={settings} availableBackups={[]} loadingBackups={false} runningBackup={false} backupResult={null}
    onSaveSettings={onSave} onRunBackupNow={vi.fn()} onLoadAvailableBackups={vi.fn()} onSettingsUpdated={vi.fn()} />
);
const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;

describe('BackupSettingsSection', () => {
  it('keeps an unsaved change when the settings are loaded again after a backup', () => {
    const { rerender } = render(section(saved));
    fireEvent.change(screen.getByLabelText('Backup time'), { target: { value: '09:00' } });
    rerender(section({ ...saved, retention_days: 14, last_backup_at: '2026-12-23T09:00:00' } as BackupSettings));
    expect(value('Backup time')).toBe('09:00');
    expect(value('Retention period in days')).toBe('14');
  });
  it('shows what was stored after Save', async () => {
    render(section(saved, vi.fn(async () => saved)));
    fireEvent.change(screen.getByLabelText('Retention period in days'), { target: { value: '07' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save settings' })); });
    expect(value('Retention period in days')).toBe('7');
  });
});
