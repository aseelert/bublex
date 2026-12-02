/** Attachment storage: in the database or in a folder (GET/PUT /api/attachment-storage, POST .../move). */
import { apiClient } from './client';

export type AttachmentStorageMode = 'database' | 'folder';
export type MoveDirection = 'to_folder' | 'to_database';

export interface AttachmentMoveState {
  state: 'idle' | 'backing_up' | 'running' | 'done' | 'done_with_errors' | 'failed';
  direction?: MoveDirection;
  total?: number;
  done?: number;
  failed?: number;
  errors?: { id: string; error: string }[];
  backup?: string | null;
  error?: string;
}

export interface AttachmentStorageStatus {
  mode: AttachmentStorageMode;
  folder: string;
  folder_is_default: boolean;
  in_database: number;
  in_database_bytes: number;
  in_folder: number;
  in_folder_bytes: number;
  missing_files: number;
  move: AttachmentMoveState;
}

export const getAttachmentStorage = async (): Promise<AttachmentStorageStatus> => (await apiClient.get('/attachment-storage')).data;

export const updateAttachmentStorage = async (body: { storage?: AttachmentStorageMode; folder?: string }): Promise<AttachmentStorageStatus> =>
  (await apiClient.put('/attachment-storage', body)).data;

export const moveAttachments = async (direction: MoveDirection): Promise<AttachmentMoveState> =>
  (await apiClient.post('/attachment-storage/move', { direction })).data;

export const getAttachmentMove = async (): Promise<AttachmentMoveState> => (await apiClient.get('/attachment-storage/move')).data;

export const isMoveActive = (m: AttachmentMoveState | undefined | null): boolean => m?.state === 'backing_up' || m?.state === 'running';
