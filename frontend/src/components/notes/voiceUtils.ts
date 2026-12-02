/** Pure helpers for the voice recorder (kept free of browser APIs so they can be unit-tested). */

const PREFERRED_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/aac'];

/** First recording format the browser supports (Chrome/Firefox: webm or ogg, Safari: mp4), or null. */
export function pickRecorderMimeType(isTypeSupported: (type: string) => boolean): string | null {
  return PREFERRED_TYPES.find((type) => isTypeSupported(type)) ?? null;
}

/** File extension for a recorded MIME type ("audio/webm;codecs=opus" -> "webm"). */
export function extensionForMime(mime: string): string {
  const base = mime.split(';')[0].trim().toLowerCase();
  if (base === 'audio/mp4' || base === 'video/mp4') return 'm4a';
  if (base === 'audio/ogg') return 'ogg';
  if (base === 'audio/wav' || base === 'audio/x-wav') return 'wav';
  if (base === 'audio/mpeg') return 'mp3';
  if (base === 'audio/aac') return 'aac';
  return 'webm';
}

/** 75 -> "1:15", 3725 -> "1:02:05". */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export type VoiceRecorderState = 'unavailable' | 'off' | 'not-ready' | 'idle';

/** What the recorder should offer, given the status from the backend and the browser's capabilities. */
export function recorderAvailability(
  status: { enabled: boolean; ready: boolean } | null,
  browserCanRecord: boolean,
): VoiceRecorderState {
  if (!status || !status.enabled) return 'off';
  if (!browserCanRecord) return 'unavailable';
  return status.ready ? 'idle' : 'not-ready';
}

/** Readable text for a failed request (the backend sends instructions in `detail`). */
export function voiceErrorMessage(error: unknown): string {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  if (typeof detail === 'string' && detail) return detail;
  const name = (error as { name?: string })?.name;
  if (name === 'NotAllowedError') return 'Microphone access was denied. Allow it in the browser and try again.';
  if (name === 'NotFoundError') return 'No microphone was found.';
  return 'Voice note failed. Check that the backend is running.';
}

/** Add a transcript to existing text: after a blank line, or as the text when there is none yet. */
export function appendTranscript(current: string, text: string): string {
  const addition = text.trim();
  if (!addition) return current;
  return current.trim() ? `${current.replace(/\s+$/, '')}\n\n${addition}` : addition;
}
