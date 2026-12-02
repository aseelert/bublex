import type { ComponentProps } from 'react';
import type { Account, Note } from '../../types';
import AccountsSidebar from '../accounts/AccountsSidebar';
import NotesListPanel from '../notes/NotesListPanel';
import NoteContentPanel from '../notes/NoteContentPanel';
import NoteInsightsRail from '../notes/NoteInsightsRail';

/**
 * One frozen prop bundle handed to every layout, so all layouts are fully
 * interchangeable. MainPage builds these directly from its existing state +
 * handlers — the values are byte-identical to what it passes today, just
 * grouped per panel. Layouts spread them onto the panels and never touch data.
 */
export interface LayoutProps {
  accountsSidebar: ComponentProps<typeof AccountsSidebar>;
  notesList: ComponentProps<typeof NotesListPanel>;
  noteContent: ComponentProps<typeof NoteContentPanel>;
  /** For layouts that render the Insights rail as its own column (e.g. Wide).
      note may be null (no note selected) — such layouts guard before rendering. */
  rail: Omit<ComponentProps<typeof NoteInsightsRail>, 'note'> & { note: Note | null };
  /** When set, the account page replaces the note content area (notes list stays visible). */
  accountPage?: {
    accountId: number;
    focusSection: string | null;
    onClose: () => void;
    onOpenNote: (note: Note) => void;
    onAccountChanged: (account: Account) => void;
  } | null;
}
