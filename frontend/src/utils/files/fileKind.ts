/**
 * How an attached file is shown: its real name (the stored `filename` is a generated id) and a
 * kind with a short label and a colour, so an Excel, a PDF or a slide deck can be told apart at a
 * glance in the account's picture library (ImagesCard).
 */
export interface FileLike {
  filename: string;
  original_filename?: string | null;
  mime_type?: string | null;
  /** A meeting transcript (marked by the user or detected): shown as its own kind. */
  is_transcript?: boolean;
}

export type FileKind = 'transcript' | 'image' | 'pdf' | 'sheet' | 'doc' | 'slides' | 'text' | 'mail' | 'audio' | 'video' | 'archive' | 'other';

/** The name the user uploaded, else the stored name. */
export function displayName(file: FileLike): string {
  return (file.original_filename || '').trim() || file.filename;
}

export function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf('.');
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : '';
}

const BY_EXT: Record<string, FileKind> = {
  pdf: 'pdf',
  xls: 'sheet', xlsx: 'sheet', xlsm: 'sheet', csv: 'sheet', numbers: 'sheet', ods: 'sheet',
  doc: 'doc', docx: 'doc', odt: 'doc', rtf: 'doc', pages: 'doc',
  ppt: 'slides', pptx: 'slides', key: 'slides', odp: 'slides',
  txt: 'text', md: 'text', json: 'text', vtt: 'text', srt: 'text', log: 'text', xml: 'text', html: 'text',
  eml: 'mail', msg: 'mail', ics: 'mail',
  mp3: 'audio', m4a: 'audio', wav: 'audio', ogg: 'audio', webm: 'audio', aac: 'audio',
  mp4: 'video', mov: 'video', mkv: 'video',
  zip: 'archive', gz: 'archive', tgz: 'archive', '7z': 'archive', rar: 'archive',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', heic: 'image',
};

export function fileKind(file: FileLike): FileKind {
  const mime = (file.mime_type || '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (file.is_transcript) return 'transcript';
  const ext = extensionOf(displayName(file)) || extensionOf(file.filename);
  if (BY_EXT[ext]) return BY_EXT[ext];
  if (mime === 'application/pdf') return 'pdf';
  if (mime.includes('spreadsheet') || mime.includes('excel') || mime === 'text/csv') return 'sheet';
  if (mime.includes('wordprocessing') || mime.includes('msword')) return 'doc';
  if (mime.includes('presentation') || mime.includes('powerpoint')) return 'slides';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('text/')) return 'text';
  return 'other';
}

/** Short badge text: the extension in capitals (XLSX, PDF), or the kind when there is none. */
export function kindLabel(file: FileLike): string {
  const ext = extensionOf(displayName(file)) || extensionOf(file.filename);
  if (ext && ext.length <= 5) return ext.toUpperCase();
  return { transcript: 'TRANSCRIPT', image: 'IMG', pdf: 'PDF', sheet: 'SHEET', doc: 'DOC', slides: 'SLIDES', text: 'TEXT', mail: 'MAIL', audio: 'AUDIO', video: 'VIDEO', archive: 'ZIP', other: 'FILE' }[fileKind(file)];
}

export const KIND_GROUP_LABEL: Record<FileKind, string> = {
  transcript: 'Transcripts',
  image: 'Pictures', pdf: 'PDF', sheet: 'Spreadsheets', doc: 'Documents', slides: 'Slides', text: 'Text',
  mail: 'Mail & invites', audio: 'Audio', video: 'Video', archive: 'Archives', other: 'Other',
};

/** German date and time, as elsewhere in Bublex: DD.MM.YYYY HH:MM (empty when unknown). */
export function dateTimeDE(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export interface FileFacts extends FileLike {
  extraction_status?: string | null;
  vectorize?: boolean;
  ai_context?: { in_summary: boolean; reason: string };
}

/** Short status chips for a file: transcript, text read, AI search, AI summary. */
export function fileStatus(file: FileFacts): Array<{ label: string; tone: 'ok' | 'info' | 'warn' | 'muted'; title: string }> {
  const out: Array<{ label: string; tone: 'ok' | 'info' | 'warn' | 'muted'; title: string }> = [];
  if (file.is_transcript) out.push({ label: 'Transcript', tone: 'info', title: 'Meeting transcript: the AI summary of its note reads it' });
  const st = file.extraction_status;
  if (st === 'done') out.push({ label: 'Text read', tone: 'ok', title: 'Bublex has read the text of this file' });
  else if (st === 'pending') out.push({ label: 'Reading…', tone: 'muted', title: 'The text is being extracted' });
  else if (st === 'error' || st === 'unsupported') out.push({ label: st === 'error' ? 'Text not readable' : 'No text', tone: 'warn', title: `Text extraction: ${st}` });
  if (file.vectorize) out.push({ label: 'In AI search', tone: 'ok', title: 'Vectorized: semantic search and the AI find it' });
  if (file.ai_context?.in_summary) out.push({ label: 'In AI summary', tone: 'ok', title: file.ai_context.reason });
  return out;
}
