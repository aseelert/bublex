// Pure helpers, constants and the persisted rail state shape (moved verbatim from NoteInsightsRail.tsx).
import { appStorage } from '../../../utils/storage';
import { FileText, FileSpreadsheet, File as FileIcon } from 'lucide-react';
import { type ActionItemStatus } from '../../../types';

export type SectionKey = 'actions' | 'links' | 'extlinks' | 'team' | 'customers' | 'tags' | 'keywords' | 'attachments' | 'details';

export interface RailState {
  collapsed: boolean;
  open: Record<SectionKey, boolean>;
}

export const LS_KEY = 'noteInsightsRail';
export const DEFAULT_STATE: RailState = {
  collapsed: false,
  open: { actions: true, links: true, extlinks: true, team: true, customers: true, tags: true, keywords: true, attachments: true, details: true },
};

export const LINK_TYPE_OPTIONS = ['related', 'follows', 'blocks', 'references', 'duplicate'];

export function loadState(): RailState {
  try {
    const raw = appStorage.getItem(LS_KEY);
    // First visit on a narrow window: start folded so the note keeps its room (the choice is remembered from then on)
    if (!raw) return typeof window !== 'undefined' && window.innerWidth < 1400 ? { ...DEFAULT_STATE, collapsed: true } : DEFAULT_STATE;
    const parsed = JSON.parse(raw);
    return {
      collapsed: !!parsed.collapsed,
      open: { ...DEFAULT_STATE.open, ...(parsed.open || {}) },
    };
  } catch {
    return DEFAULT_STATE;
  }
}

export const STATUS_STYLES: Record<ActionItemStatus, { label: string; cls: string }> = {
  open: { label: 'Open', cls: 'bg-blue-100 text-blue-700' },
  in_progress: { label: 'In progress', cls: 'bg-amber-100 text-amber-700' },
  completed: { label: 'Done', cls: 'bg-green-100 text-green-700' },
  cancelled: { label: 'Cancelled', cls: 'bg-apple-gray-200 text-apple-gray-500' },
};

export const LINK_TYPE_STYLES: Record<string, string> = {
  related: 'bg-apple-blue-50 text-apple-blue-700',
  follows: 'bg-green-100 text-green-700',
  blocks: 'bg-red-100 text-red-700',
  references: 'bg-apple-gray-100 text-apple-gray-600',
  duplicate: 'bg-purple-100 text-purple-700',
};

// Note-type taxonomy badge. Derived from note.meeting_type. Colors reuse the
// existing meeting-type tokens (customer -> existing online/onsite hue,
// generic -> neutral gray); partner/internal keep their existing colors.
export const NOTE_TYPE_BADGE: Record<string, { label: string; cls: string }> = {
  internal: { label: 'Internal', cls: 'bg-meeting-internal text-white' },
  customer: { label: 'Customer', cls: 'bg-meeting-customer text-white' },
  onsite: { label: 'On-site Customer', cls: 'bg-meeting-onsite text-white' },
  email: { label: 'E-Mail', cls: 'bg-meeting-email text-white' },
  partner: { label: 'Partner', cls: 'bg-meeting-partner text-white' },
  generic: { label: 'Generic', cls: 'bg-meeting-generic text-white' },
};

// Legacy 'online' value (pre-migration) maps to 'customer' for display/color.
export function normalizeNoteType(t?: string): string {
  if (t === 'online') return 'customer';
  if (t === 'email') return 'email';
  return t || 'internal';
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('');
}

export function isOverdue(due?: string, status?: ActionItemStatus): boolean {
  if (!due || status === 'completed' || status === 'cancelled') return false;
  const d = new Date(due);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return d < today;
}

export function fmtDate(d?: string): string {
  if (!d) return '';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
}

// Full, detailed date + time (with seconds) for the Details section.
export function fmtDateTime(value?: string): string {
  if (!value) return '';
  const hasTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value);
  const normalized = hasTz ? value : `${value.replace(' ', 'T')}Z`;
  const dt = new Date(normalized);
  if (isNaN(dt.getTime())) return value;
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).format(dt);
}

// Human-readable file size.
export function fmtSize(bytes?: number): string {
  if (bytes == null || isNaN(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

// Pick a lucide file icon based on mime type.
export function fileIconFor(mime?: string): typeof FileText {
  const m = (mime || '').toLowerCase();
  if (m.includes('sheet') || m.includes('excel') || m.includes('csv') || m.includes('spreadsheet')) {
    return FileSpreadsheet;
  }
  if (m.includes('pdf') || m.includes('word') || m.includes('document') || m.startsWith('text/')) {
    return FileText;
  }
  return FileIcon;
}

// Tiny hint reflecting the extraction/index status of a file's text.
export function extractionHint(status?: string): { label: string; cls: string } | null {
  switch (status) {
    case 'indexed':
    case 'completed':
    case 'done':
      return { label: 'indexed', cls: 'text-green-600' };
    case 'pending':
    case 'processing':
      return { label: 'indexing…', cls: 'text-apple-gray-400' };
    case 'unsupported':
      return { label: 'unsupported', cls: 'text-apple-gray-400' };
    case 'failed':
    case 'error':
      return { label: 'failed', cls: 'text-red-500' };
    default:
      return status ? { label: status, cls: 'text-apple-gray-400' } : null;
  }
}

// Allow-listed upload types (mirrors the backend's accepted set).
export const FILE_ACCEPT = [
  'image/*',
  'application/pdf',
  'text/plain', 'text/csv', 'text/markdown', 'text/html',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/vtt', 'application/x-subrip',
  '.pdf', '.txt', '.csv', '.md', '.html', '.htm', '.doc', '.docx', '.xls', '.xlsx',
  '.vtt', '.srt', // Teams / subtitle transcripts
].join(',');
