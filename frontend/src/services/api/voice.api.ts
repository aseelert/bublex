/**
 * Voice Notes API
 * Local transcription of recordings made in the note editor.
 */
import { apiClient } from './client';
import { stoppable } from './ai-stop.api';
import type { VoiceStatus } from '../../types';
import type { NoteImage } from './images.api';

export interface VoiceTranscription {
  text: string;
  language: string | null;
  duration_seconds: number | null;
  /** The transcript, stored as a .txt attachment marked as transcript (null when no note id was given). */
  attachment: NoteImage | null;
  audio_kept: boolean;
  audio_attachment: NoteImage | null;
}

export const getVoiceStatus = async (): Promise<VoiceStatus> => {
  const response = await apiClient.get('/voice/status');
  return response.data;
};

/** Upload a recording; the backend transcribes it locally and attaches the transcript to the note.
 *  Without a note id (note not saved yet) nothing is stored and only the text comes back. */
export const transcribeRecording = async (
  noteId: number | null,
  audio: Blob,
  options: { filename: string; language?: string; keepAudio?: boolean },
): Promise<VoiceTranscription> => {
  const form = new FormData();
  form.append('file', audio, options.filename);
  if (noteId !== null) form.append('note_id', String(noteId));
  if (options.language) form.append('language', options.language);
  form.append('keep_audio', String(!!options.keepAudio));
  const response = await apiClient.post('/voice/transcribe', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 0, // transcription of a long recording can take minutes
  });
  return response.data;
};

export interface MeetingMinutes {
  /** Markdown: ## Summary, ## Decisions, ## Next steps. */
  summary: string;
  /** The model that wrote it (AI feature `meeting_summary`). */
  model: string | null;
}

/** Meeting minutes from a transcript, written by the local model. Nothing is stored. */
export const summarizeMeeting = async (text: string, language?: string, signal?: AbortSignal): Promise<MeetingMinutes> => {
  const response = await apiClient.post('/voice/summarize', { text, language: language || null }, stoppable(signal, { timeout: 0 }));
  return response.data;
};
