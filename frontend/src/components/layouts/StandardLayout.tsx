import AccountsSidebar from '../accounts/AccountsSidebar';
import NotesListPanel from '../notes/NotesListPanel';
import NoteContentPanel from '../notes/NoteContentPanel';
import AccountPage from '../account-page/AccountPage';
import type { LayoutProps } from './types';
import PanelErrorBoundary from '../common/PanelErrorBoundary';

/**
 * Standard — the current three-column workspace:
 * Accounts · Notes · Content (Insights rail inside the content panel).
 */
export default function StandardLayout({ accountsSidebar, notesList, noteContent, accountPage }: LayoutProps) {
  return (
    <div className="flex-1 flex overflow-hidden min-h-0">
      <AccountsSidebar {...accountsSidebar} />
      <PanelErrorBoundary panel="notes list"><NotesListPanel {...notesList} /></PanelErrorBoundary>
      {accountPage ? (
        <AccountPage key={accountPage.accountId} embedded {...accountPage} />
      ) : (
        <PanelErrorBoundary panel="note editor" resetKey={String(noteContent.note?.id ?? '')}><NoteContentPanel {...noteContent} /></PanelErrorBoundary>
      )}
    </div>
  );
}
