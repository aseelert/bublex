import { archiveEntity, restoreEntity, type ArchiveKind } from '../../services/api/archive.api';
import { showToast } from '../common/Toast';
import { showUndoToast } from '../common/UndoToast';
import { maskAccountText } from '../../utils/account/accountMask';

export const KIND_LABEL: Record<ArchiveKind, string> = {
  account: 'Account',
  person: 'Person',
  customer: 'Customer',
  cluster: 'Cluster',
};

/**
 * Archives one thing and shows a toast with Undo (8 seconds). `onChanged` runs after the archive ('archived') and
 * after an undo ('restored'), so the caller reloads its lists. Returns true when the archive worked.
 */
export async function archiveWithUndo(
  kind: ArchiveKind,
  id: number,
  name: string,
  onChanged?: (event: 'archived' | 'restored') => void | Promise<void>,
): Promise<boolean> {
  const shown = kind === 'account' ? maskAccountText(name) : name; // masked while "Mask account names" is on
  try {
    await archiveEntity(kind, id);
  } catch (error) {
    console.error('Archive failed', error);
    showToast(`Could not archive “${shown}”.`, 'error');
    return false;
  }
  await onChanged?.('archived');
  showUndoToast({
    message: `${KIND_LABEL[kind]} “${shown}” archived. Find it under Settings → Archive.`,
    onUndo: async () => {
      try {
        await restoreEntity(kind, id);
        await onChanged?.('restored');
      } catch (error) {
        console.error('Restore failed', error);
        showToast(`Could not restore “${shown}”.`, 'error');
      }
    },
  });
  return true;
}
