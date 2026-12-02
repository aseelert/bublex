/**
 * Note Versions API Client
 * ========================
 * 
 * API client for note version history operations.
 * 
 * Features:
 *   - List all versions for a note
 *   - Get specific version details
 *   - Restore note to previous version
 *   - Compare two versions (diff)
 */
import { apiClient } from './client';

export interface NoteVersion {
  id: number;
  note_id: number;
  version_number: number;
  title: string;
  content: string | null;
  created_by: string | null;
  created_at: string;
  change_summary: string | null;
}

export interface NoteVersionsResponse {
  note_id: number;
  total_versions: number;
  versions: NoteVersion[];
}

export interface VersionComparisonResponse {
  note_id: number;
  version1: {
    number: number;
    title: string;
    created_at: string;
  };
  version2: {
    number: number;
    title: string;
    created_at: string;
  };
  diff: string[];
  stats: {
    additions: number;
    deletions: number;
    total_changes: number;
  };
}

export interface RestoreVersionResponse {
  message: string;
  note: {
    id: number;
    title: string;
    content: string | null;
    updated_at: string;
  };
  new_version_number: number;
}

/**
 * Get all versions for a note
 */
export const getNoteVersions = async (
  noteId: number,
  skip: number = 0,
  limit: number = 50
): Promise<NoteVersionsResponse> => {
  const response = await apiClient.get(`/notes/${noteId}/versions`, {
    params: { skip, limit }
  });
  return response.data;
};

/**
 * Get a specific version of a note
 */
export const getNoteVersion = async (
  noteId: number,
  versionNumber: number
): Promise<NoteVersion> => {
  const response = await apiClient.get(`/notes/${noteId}/versions/${versionNumber}`);
  return response.data;
};

/**
 * Restore a note to a previous version
 */
export const restoreNoteVersion = async (
  noteId: number,
  versionNumber: number
): Promise<RestoreVersionResponse> => {
  const response = await apiClient.post(`/notes/${noteId}/versions/${versionNumber}/restore`);
  return response.data;
};

/**
 * Compare two versions of a note
 */
export const compareNoteVersions = async (
  noteId: number,
  version1: number,
  version2: number
): Promise<VersionComparisonResponse> => {
  const response = await apiClient.get(`/notes/${noteId}/versions/compare`, {
    params: { v1: version1, v2: version2 }
  });
  return response.data;
};

/**
 * Delete a specific version of a note
 */
export const deleteNoteVersion = async (
  noteId: number,
  versionNumber: number
): Promise<{ message: string }> => {
  const response = await apiClient.delete(`/notes/${noteId}/versions/${versionNumber}`);
  return response.data;
};

/**
 * Delete old versions, keeping only the most recent N versions
 */
export const deleteOldVersions = async (
  noteId: number,
  keep: number = 1
): Promise<{ message: string; deleted_count: number; kept_count: number }> => {
  const response = await apiClient.delete(`/notes/${noteId}/versions`, {
    params: { keep }
  });
  return response.data;
};