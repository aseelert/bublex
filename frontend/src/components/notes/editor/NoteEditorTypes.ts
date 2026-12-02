/**
 * NoteEditorTypes
 * ================
 * 
 * Type definitions, interfaces, and constants for the NoteEditor component.
 * Extracted from NoteEditor.tsx for better maintainability and AI-assisted coding.
 */

import type { Note, Person, SalesforceOpportunity, MeetingType } from '../../../types';

/**
 * Props for the NoteEditor component
 */
export interface NoteEditorProps {
  accountId: number;
  note?: Note;
  duplicateFrom?: Note;
  onClose: () => void;
  onSave: (updatedNote?: Note) => void;
  /** Close the editor and show this note instead (used by the duplicate warning's "Open existing"). */
  onOpenExistingNote?: (noteId: number) => void;
  /** New note only: start the voice recorder right after the editor opens (when voice notes are enabled and ready). */
  startRecording?: boolean;
  /** New note only: text to start with (a Teams transcript from the Home board). */
  initialTitle?: string;
  initialContent?: string;
}

/**
 * Internal state for the NoteEditor
 */
export interface NoteEditorState {
  title: string;
  content: string;
  dueDate: string;
  meetingType: MeetingType;
  locationCity: string;
  locationAddress: string;
  selectedPersons: number[];
  selectedTags: string[];
  persons: Person[];
  tagInput: string;
  noteOpportunities: SalesforceOpportunity[];
  allOpportunities: SalesforceOpportunity[];
  opportunityTitle: string;
  opportunityLink: string;
  loading: boolean;
  errorMessage: string | null;
  autoSavedNoteId: number | null;
  lastAutoSavedAt: Date | null;
  isEmbedding: boolean;
  isRewriting: boolean;
  rewrittenContent: string | null;
  editableRewrittenContent: string;
  showRewritePreview: boolean;
  showRewriteRenderedPreview: boolean;
  rewriteModelUsed: string | null;
  showApplyConfirm: boolean;
  showCloseConfirm: boolean;
  targetLanguage: 'auto' | 'de' | 'en';
  autoSaveEnabled: boolean;
  showPreview: boolean;
  isGeneratingTitle: boolean;
}

/**
 * Product / topic tags offered as quick-add chips (examples; any free text works too)
 */
export const PRODUCT_TAGS = [
  'Data platform',
  'Data integration',
  'Data governance',
  'Analytics',
  'Machine learning',
  'Generative AI',
  'Database',
  'Storage',
  'Containers',
  'Security',
  'Migration',
  'Consulting',
  'Training'
] as const;

/**
 * Helper to get today's date in YYYY-MM-DD format
 */
export const getTodayDate = (): string => {
  const today = new Date();
  return today.toISOString().split('T')[0];
};

/**
 * Format auto-save timestamp for display
 */
export const formatAutoSaveTime = (value: Date): string =>
  new Intl.DateTimeFormat('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'Europe/Berlin', // CET/CEST (UTC+1/UTC+2)
  }).format(value);