/**
 * Images API
 * Image upload and management
 */
import { apiClient } from './client';

export interface ImageUploadResponse {
  id: string;  // UUID as string
  filename: string;
  url: string;
  mime_type: string;
}

export interface ImageInfo {
  id: string;
  filename: string;
  /** The name the file was uploaded with (filename is a generated id). */
  original_filename?: string | null;
  url: string;
  mime_type: string;
  size_bytes: number;
  kind?: 'image' | 'file' | null;
  /** Searchable by the AI (per-file switch). */
  vectorize?: boolean;
  /** Text extraction: null | pending | done | unsupported | error. */
  extraction_status?: string | null;
  is_transcript?: boolean;
  transcript_source?: 'marked' | 'detected' | null;
  /** Whether the AI summary reads this file, and why / why not. */
  ai_context?: { in_summary: boolean; supported?: boolean; reason: string };
  created_at: string | null;
  note_id: number | null;
  note_title: string | null;
  account_id: number | null;
  account_name: string | null;
}

export const uploadImage = async (noteId: number | null, imageData: string): Promise<ImageUploadResponse> => {
  const response = await apiClient.post('/images/upload', imageData, {
    params: {
      note_id: noteId || undefined,
    },
    headers: {
      'Content-Type': 'text/plain',
    },
    transformRequest: [(data) => data], // Send raw string without JSON encoding
  });
  return response.data;
};

export interface NoteImage {
  id: string;
  filename: string;
  url: string;
  mime_type: string;
  created_at: string | null;
  original_filename?: string;
  kind?: 'image' | 'file';
  size_bytes?: number;
  vectorize?: boolean;
  extraction_status?: string;
  /** Transcript status: marked by the user, detected automatically, or neither. */
  is_transcript?: boolean;
  transcript_source?: 'marked' | 'detected' | null;
  /** Whether this file feeds the AI summary, and why / why not. */
  ai_context?: { in_summary: boolean; supported?: boolean; reason: string };
}

/** Get all images attached to a note (insertion order). */
export const getNoteImages = async (noteId: number): Promise<NoteImage[]> => {
  const response = await apiClient.get(`/images/note/${noteId}`);
  return response.data;
};

export const getImageUrl = (imageId: string): string => {
  return `/api/images/${imageId}`;
};

/** URL to download a file attachment (served as Content-Disposition: attachment). */
export const getDownloadUrl = (imageId: string): string => {
  return `/api/images/${imageId}/download`;
};

/**
 * Upload a generic file attachment (any allow-listed type) via multipart.
 * `vectorize` controls whether the extracted text is added to AI search/embeddings.
 */
export const uploadFile = async (
  file: File,
  noteId?: number,
  vectorize = false,
): Promise<NoteImage> => {
  const form = new FormData();
  form.append('file', file);
  if (noteId != null) form.append('note_id', String(noteId));
  form.append('vectorize', String(vectorize));
  // The apiClient defaults to Content-Type: application/json; for multipart we
  // must override so axios sets multipart/form-data WITH the boundary, otherwise
  // FastAPI cannot parse the upload (422) and the upload silently fails.
  const response = await apiClient.post('/images/upload-file', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return response.data;
};

/** Toggle whether a file's extracted text feeds AI search/embeddings. */
export const setImageVectorize = async (imageId: string, vectorize: boolean): Promise<NoteImage> => {
  const response = await apiClient.put(`/images/${imageId}/vectorize`, { vectorize });
  return response.data;
};

/** Mark a file as a transcript (true), not a transcript (false), or back to auto-detection (null). */
export const setImageTranscript = async (imageId: string, transcript: boolean | null): Promise<NoteImage> => {
  const response = await apiClient.put(`/images/${imageId}/transcript`, { transcript });
  return response.data;
};

export const deleteImage = async (imageId: string): Promise<void> => {
  await apiClient.delete(`/images/${imageId}`);
};

export interface FileTextResponse {
  id: string;
  filename: string;
  mime_type?: string;
  kind?: string;
  extraction_status?: string | null;
  text: string;
}

/** Get an attachment's readable plain text (for previewing docs/transcripts/txt). */
export const getFileText = async (imageId: string): Promise<FileTextResponse> => {
  const response = await apiClient.get(`/images/${imageId}/text`);
  return response.data;
};

export const linkImagesToNote = async (noteId: number, imageIds: string[]): Promise<void> => {
  // Send image_ids as array in query params
  const params = new URLSearchParams();
  params.append('note_id', noteId.toString());
  imageIds.forEach(id => params.append('image_ids', id));
  await apiClient.put(`/images/link-to-note?${params.toString()}`);
};

export const getAllImages = async (params?: { account_id?: number }): Promise<ImageInfo[]> => {
  const response = await apiClient.get('/images', { params });
  return response.data;
};
