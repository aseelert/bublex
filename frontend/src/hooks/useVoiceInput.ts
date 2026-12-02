/**
 * useVoiceInput
 * =============
 * Dictation for a text field: record with the browser's MediaRecorder, transcribe locally through
 * POST /api/voice/transcribe (faster-whisper on this computer, nothing is stored without a note id) and hand
 * the text to `onText`. Reuses the voice-notes feature: it needs the `voice_notes` flag and the speech model
 * (Settings, Voice notes); otherwise `availability` says why the microphone is not offered.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getVoiceStatus, transcribeRecording } from '../services/api/voice.api';
import type { VoiceStatus } from '../types';
import { extensionForMime, pickRecorderMimeType, recorderAvailability, voiceErrorMessage } from '../components/notes/voiceUtils';

export type VoicePhase = 'idle' | 'recording' | 'transcribing';
const MAX_SECONDS = 5 * 60; // a chat message is short; stop by itself after five minutes

export function useVoiceInput(onText: (text: string) => void, language?: string) {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<number | null>(null);
  const latest = useRef({ onText, language });
  latest.current = { onText, language };

  const browserCanRecord = typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

  const refreshStatus = useCallback(() => {
    getVoiceStatus().then(setStatus).catch(() => setStatus(null));
  }, []);
  useEffect(() => { refreshStatus(); }, [refreshStatus]);

  const release = useCallback(() => {
    if (timer.current != null) window.clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  useEffect(() => () => {
    if (recorder.current && recorder.current.state !== 'inactive') { recorder.current.onstop = null; recorder.current.stop(); }
    release();
  }, [release]);

  const finish = useCallback(async (mime: string) => {
    release();
    const blob = new Blob(chunks.current, { type: mime });
    chunks.current = [];
    if (blob.size === 0) { setPhase('idle'); setError('Nothing was recorded.'); return; }
    setPhase('transcribing');
    try {
      const done = await transcribeRecording(null, blob, { filename: `chat-voice.${extensionForMime(mime)}`, language: latest.current.language || undefined });
      if (done.text.trim()) latest.current.onText(done.text.trim());
      else setError('No speech was found.');
    } catch (e) {
      setError(voiceErrorMessage(e));
    } finally {
      setPhase('idle');
    }
  }, [release]);

  const start = useCallback(async () => {
    setError(null);
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = media;
      const mime = pickRecorderMimeType((t) => MediaRecorder.isTypeSupported(t)) ?? '';
      const rec = mime ? new MediaRecorder(media, { mimeType: mime }) : new MediaRecorder(media);
      recorder.current = rec;
      chunks.current = [];
      rec.ondataavailable = (e) => e.data.size > 0 && chunks.current.push(e.data);
      rec.onstop = () => void finish(rec.mimeType || mime || 'audio/webm');
      rec.start(1000);
      setSeconds(0);
      setPhase('recording');
      timer.current = window.setInterval(() => {
        setSeconds((s) => {
          if (s + 1 >= MAX_SECONDS && recorder.current?.state === 'recording') recorder.current.stop();
          return s + 1;
        });
      }, 1000);
    } catch (e) {
      release();
      setError(voiceErrorMessage(e));
    }
  }, [finish, release]);

  const stop = useCallback(() => {
    if (recorder.current && recorder.current.state !== 'inactive') recorder.current.stop();
  }, []);

  /** Throw the recording away without transcribing it. */
  const cancel = useCallback(() => {
    if (recorder.current && recorder.current.state !== 'inactive') { recorder.current.onstop = null; recorder.current.stop(); }
    chunks.current = [];
    release();
    setPhase('idle');
  }, [release]);

  return { status, phase, seconds, error, clearError: () => setError(null), availability: recorderAvailability(status, browserCanRecord), start, stop, cancel, refreshStatus };
}
