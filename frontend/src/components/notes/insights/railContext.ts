import type { ReactNode } from 'react';
import type { Note } from '../../../types';
import type { SectionKey } from './railUtils';
import type { useRailCore } from './useRailCore';
import type { useRailEditing } from './useRailEditing';

/** Everything the rail sections and popups read: hook results plus the render helpers. */
export type RailCtx = ReturnType<typeof useRailCore> & ReturnType<typeof useRailEditing> & {
  note: Note;
  onNavigateToActivity?: (activityId: number) => void;
  onOpenOpportunity?: (id: number) => void;
  onNoteUpdate?: (note: Note) => void;
  SectionHeader: (p: { icon: ReactNode; title: string; count?: number; k: SectionKey; accent?: boolean }) => JSX.Element;
  card: (accent: boolean) => string;
};
