/**
 * Optimistic locking, client side.
 *
 * Editors send the `updated_at` they loaded as `expected_updated_at`. When the record was changed
 * elsewhere (another window, the MCP tools), the API answers 409 with
 * `detail = { code: 'edit_conflict', message, current_updated_at, current }`.
 */

export interface EditConflict<T = unknown> {
  message: string;
  /** updated_at of the record as stored right now. */
  currentUpdatedAt: string | null;
  /** The record as stored right now. */
  current: T | null;
}

/** The conflict described by an API error, or null when the error is something else. */
export function parseEditConflict<T = unknown>(error: unknown): EditConflict<T> | null {
  const response = (error as { response?: { status?: number; data?: { detail?: unknown } } } | null)?.response;
  if (!response || response.status !== 409) return null;
  const detail = response.data?.detail as
    | { code?: string; message?: string; current_updated_at?: string | null; current?: T }
    | undefined;
  if (!detail || typeof detail !== 'object' || detail.code !== 'edit_conflict') return null;
  return {
    message: detail.message ?? 'This was changed elsewhere.',
    currentUpdatedAt: detail.current_updated_at ?? null,
    current: detail.current ?? null,
  };
}

/** Adds `expected_updated_at` to an update body when a loaded timestamp is known (and no overwrite was chosen). */
export function withExpectedUpdatedAt<T extends object>(
  update: T,
  loadedUpdatedAt: string | null | undefined,
  overwrite = false,
): T & { expected_updated_at?: string } {
  if (overwrite || !loadedUpdatedAt) return update;
  return { ...update, expected_updated_at: loadedUpdatedAt };
}

export const EDIT_CONFLICT_TITLE = 'This was changed elsewhere';
export const EDIT_CONFLICT_MESSAGE =
  'A newer version was saved while you were editing (another window, or an AI tool). ' +
  'Reload shows the newer version and drops your edits. Keep my version saves yours over it.';
