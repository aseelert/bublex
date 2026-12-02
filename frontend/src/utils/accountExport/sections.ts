/**
 * Section choices of the account export and import: labels, dependency rules and presets.
 * Pure logic, no React.
 */
import type { ExportSection } from '../../types';

export interface SectionInfo {
  key: ExportSection;
  label: string;
  hint: string;
  /** This section only makes sense when "notes" is selected too. */
  needsNotes: boolean;
}

/** Display order. Account metadata (name, region, location, colour) is always included and not listed. */
export const SECTION_INFO: readonly SectionInfo[] = [
  { key: 'notes', label: 'Notes', hint: 'Titles, text, dates, types and the note tags.', needsNotes: false },
  { key: 'attachments', label: 'Images and files', hint: 'Attached to the notes. Files above the size limit are left out.', needsNotes: true },
  { key: 'note_versions', label: 'Note history', hint: 'Earlier versions of each note.', needsNotes: true },
  { key: 'note_links', label: 'Note links', hint: 'Related notes, references and blockers between notes.', needsNotes: true },
  { key: 'activities', label: 'Activities', hint: 'Open and finished activities of the account.', needsNotes: false },
  { key: 'recurring', label: 'Recurring activities', hint: 'The templates that create activities on a schedule.', needsNotes: false },
  { key: 'opportunities', label: 'Opportunities and links', hint: 'Salesforce, Box, Mural and other links with their stage and amount.', needsNotes: false },
  { key: 'people', label: 'Team', hint: 'Names and roles of the people on the account. No contact data.', needsNotes: false },
  { key: 'customers', label: 'Customer contacts', hint: 'Name, title, e-mail, phone and address of the customer contacts.', needsNotes: false },
  { key: 'tags', label: 'Tags', hint: 'Tags used on the notes and activities.', needsNotes: false },
  { key: 'clusters', label: 'Groups (clusters)', hint: 'Which groups the account belongs to.', needsNotes: false },
];

export const ALL_SECTIONS: readonly ExportSection[] = SECTION_INFO.map((s) => s.key);

/** Sections that are switched off together with notes. */
export const NOTE_DEPENDENT_SECTIONS: readonly ExportSection[] = SECTION_INFO.filter((s) => s.needsNotes).map((s) => s.key);

export function sectionLabel(key: string): string {
  return SECTION_INFO.find((s) => s.key === key)?.label ?? humanizeKey(key);
}

export function humanizeKey(key: string): string {
  const text = key.replace(/_/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : key;
}

export function isKnownSection(value: string): value is ExportSection {
  return (ALL_SECTIONS as readonly string[]).includes(value);
}

/** Display order, no duplicates, no unknown names; attachments, history and links drop out when notes is off. */
export function normalizeSections(sections: readonly string[]): ExportSection[] {
  const chosen = new Set(sections.filter(isKnownSection));
  if (!chosen.has('notes')) NOTE_DEPENDENT_SECTIONS.forEach((key) => chosen.delete(key));
  return ALL_SECTIONS.filter((key) => chosen.has(key));
}

/** Can the user tick this box right now? Dependent sections stay off while notes is off. */
export function isSectionSelectable(key: ExportSection, selected: readonly string[]): boolean {
  const info = SECTION_INFO.find((s) => s.key === key);
  return !info?.needsNotes || selected.includes('notes');
}

/** Tick or untick one section and apply the dependency rules. */
export function toggleSection(selected: readonly string[], key: ExportSection, on: boolean): ExportSection[] {
  if (on && !isSectionSelectable(key, selected)) return normalizeSections(selected);
  const next = new Set(selected);
  if (on) next.add(key);
  else next.delete(key);
  return normalizeSections([...next]);
}

export type PresetId = 'everything' | 'notes_only' | 'notes_without_people' | 'customer_data';

export interface Preset {
  id: PresetId;
  label: string;
  description: string;
  sections: ExportSection[];
}

export const PRESETS: readonly Preset[] = [
  {
    id: 'everything',
    label: 'Everything',
    description: 'The complete account history, for a handover.',
    sections: normalizeSections(ALL_SECTIONS),
  },
  {
    id: 'notes_only',
    label: 'Notes only',
    description: 'Notes with images, history, links and tags, and the team and customer contacts they mention.',
    sections: normalizeSections(['notes', 'attachments', 'note_versions', 'note_links', 'tags', 'people', 'customers']),
  },
  {
    id: 'notes_without_people',
    label: 'Notes without people',
    description: 'Notes with images, history, links and tags. Nobody is named as team member or customer contact.',
    sections: normalizeSections(['notes', 'attachments', 'note_versions', 'note_links', 'tags']),
  },
  {
    id: 'customer_data',
    label: 'Customer data only',
    description: 'Customer contacts and opportunities. No notes, no activities, no team.',
    sections: normalizeSections(['customers', 'opportunities']),
  },
];

export function applyPreset(id: PresetId): ExportSection[] {
  return [...(PRESETS.find((p) => p.id === id)?.sections ?? [])];
}

/** The preset that matches the selection exactly, or null when the user changed it by hand. */
export function matchingPreset(selected: readonly string[]): PresetId | null {
  const current = normalizeSections(selected).join('|');
  return PRESETS.find((p) => p.sections.join('|') === current)?.id ?? null;
}

/** What an export never contains, shown next to the Export button. */
export const NOT_INCLUDED: readonly string[] = [
  'Search index data (embeddings): the receiving Bublex rebuilds them after the import.',
  'Anything that belongs to another account.',
  'Sensitive notes, unless you switch them on and protect the file with a passphrase.',
  'Settings, AI prompts, templates and saved views.',
];
