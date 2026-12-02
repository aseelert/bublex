import AccountsSidebar from '../accounts/AccountsSidebar';
import NotesListPanel from '../notes/NotesListPanel';
import NoteContentPanel from '../notes/NoteContentPanel';
import AccountPage from '../account-page/AccountPage';
import type { LayoutProps } from './types';

/**
 * Standard — the current three-column workspace:
 * Accounts · Notes · Content (Insights rail inside the content panel).
 */
export default function StandardLayout({ accountsSidebar, notesList, noteContent, accountPage }: LayoutProps) {
  return (
    <div className="flex-1 flex overflow-hidden min-h-0">
      <AccountsSidebar {...accountsSidebar} />
      <NotesListPanel {...notesList} />
      {accountPage ? (
        <AccountPage key={accountPage.accountId} embedded {...accountPage} />
      ) : (
        <NoteContentPanel {...noteContent} />
      )}
    </div>
  );
}
