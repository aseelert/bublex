import type { ComponentProps } from 'react';
import type { Account, Note } from '../../types';
import type { PhonePane } from '../../hooks/usePhonePane';
import AccountsSidebar from '../accounts/AccountsSidebar';
import NotesListPanel from '../notes/NotesListPanel';
import NoteContentPanel from '../notes/NoteContentPanel';

/**
 * One frozen prop bundle handed to the layout (Bubble is the only layout).
 * MainPage builds it from its state and handlers, grouped per panel. The
 * layout spreads the groups onto the panels and never touches data.
 */
export interface LayoutProps {
  /** At phone width: the one pane that is shown. Null on wider windows. */
  phone: PhonePane | null;
  accountsSidebar: ComponentProps<typeof AccountsSidebar>;
  notesList: ComponentProps<typeof NotesListPanel>;
  noteContent: ComponentProps<typeof NoteContentPanel>;
  /** When set, the account page replaces the note content area (notes list stays visible). */
  accountPage?: {
    accountId: number;
    focusSection: string | null;
    onClose: () => void;
    onOpenNote: (note: Note) => void;
    onAccountChanged: (account: Account) => void;
  } | null;
}
