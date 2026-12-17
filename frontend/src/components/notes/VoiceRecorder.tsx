/**
 * VoiceRecorder
 * =============
 *
 * Record bar at the top of the note editor. Records with the browser's MediaRecorder and uploads the
 * recording to POST /api/voice/transcribe, which transcribes it on this computer.
 * - The text is added to the note text (`onInsertText`, ticked by default; the user saves the note as usual).
 * - Saved notes can also keep it as a transcript attachment (read by the AI summary, not vectorized) and
 *   keep the audio. A new note (no id yet) only gets the text; nothing is stored on the server.
 *
 * - Shown only while the `voice_notes` feature is on. When the optional faster-whisper package or the
 *   speech model is missing the button explains what to install (nothing is downloaded automatically).
 * - The recording is discarded after transcription unless "Keep the audio file" is ticked.
 * - "Summarize afterwards" runs the existing AI summary on the note; the result is shown here.
 * - "Write meeting minutes" asks the local model (AI feature `meeting_summary`, model pill) for summary, decisions and
 *   next steps of the transcript; the user adds them to the note text with one click. Works for new notes too.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Mic, RefreshCw, Square, X } from 'lucide-react';
import { getVoiceStatus, transcribeRecording, summarizeNote, summarizeMeeting } from '../../services/api';
import type { VoiceTranscription } from '../../services/api';
import type { VoiceStatus } from '../../types';
import { extensionForMime, formatDuration, pickRecorderMimeType, recorderAvailability, voiceErrorMessage } from './voiceUtils';
import BxSelect from '../common/BxSelect';
import AiBubbles from '../common/AiBubbles';
import AiStopButton from '../common/AiStopButton';
import { useCancelableRequest } from '../../hooks/useCancelableRequest';
import { isAiStopped } from '../../utils/ai/aiStop';
import AiModelPill from '../common/AiModelPill';
import { floatingLayerOpen, isOutside } from '../../utils/floatingLayer';

const MAX_SECONDS = 60 * 60; // stop automatically after an hour

interface VoiceRecorderProps {
  /** null while the note is not saved yet. */
  noteId: number | null;
  accountId: number;
  /** Called after the transcript was attached, so the attachment lists refresh. */
  onTranscribed: () => void;
  /** New note: receives the transcribed text so the editor can add it to the note text. */
  onInsertText?: (text: string) => void;
  /** `bar` (default): the full bar of the note editor. `compact`: one small button for a toolbar row, messages in a popover.
   *  `bubble`: a pill for the Bubble editor's top bar; the options and messages are in a popover. */
  variant?: 'bar' | 'compact' | 'bubble';
  /** Where the text goes, used in the messages ("the note text", "the description"). */
  place?: string;
  /** Start recording as soon as the recorder is available (once). Used by Home's Voice capture. */
  autoStart?: boolean;
}

type Phase = 'idle' | 'recording' | 'transcribing';

export function VoiceRecorder({ noteId, accountId, onTranscribed, onInsertText, variant = 'bar', place = 'the note text', autoStart = false }: VoiceRecorderProps) {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [seconds, setSeconds] = useState(0);
  const [language, setLanguage] = useState('');
  const [keepAudio, setKeepAudio] = useState(false);
  const [insertText, setInsertText] = useState(true);
  const [attachFile, setAttachFile] = useState(false);
  const [summarize, setSummarize] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VoiceTranscription | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [minutesWanted, setMinutesWanted] = useState(false);
  const [minutes, setMinutes] = useState<string | null>(null);
  const [writingMinutes, setWritingMinutes] = useState(false);
  const minutesRequest = useCancelableRequest(); // the Stop button while the minutes are written; the transcript stays
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<number | null>(null);
  // the recording's stop handler was created when it started: always call the latest callbacks
  const callbacks = useRef({ onTranscribed, onInsertText });
  callbacks.current = { onTranscribed, onInsertText };

  const browserCanRecord = typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

  useEffect(() => {
    let active = true;
    getVoiceStatus()
      .then((s) => active && setStatus(s))
      .catch(() => active && setStatus(null));
    return () => {
      active = false;
    };
  }, []);

  // bubble variant: the popover opens by itself when there is something to read, closes on an outside click
  useEffect(() => {
    if (result || summary || error || minutes || writingMinutes) setOpen(true);
  }, [result, summary, error, minutes, writingMinutes]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (isOutside(rootRef.current, e.target)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !floatingLayerOpen()) { e.preventDefault(); setOpen(false); } };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc, true); };
  }, [open]);

  const stopTimerAndStream = useCallback(() => {
    if (timer.current != null) window.clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  useEffect(
    () => () => {
      // leaving the editor while recording: drop the recording, release the microphone
      if (recorder.current && recorder.current.state !== 'inactive') {
        recorder.current.onstop = null;
        recorder.current.stop();
      }
      stopTimerAndStream();
    },
    [stopTimerAndStream],
  );

  const finish = useCallback(
    async (mime: string) => {
      stopTimerAndStream();
      const blob = new Blob(chunks.current, { type: mime });
      chunks.current = [];
      if (blob.size === 0) {
        setPhase('idle');
        setError('Nothing was recorded.');
        return;
      }
      setPhase('transcribing');
      try {
        // the server only stores something (transcript file, audio) when a note id is sent
        const store = noteId !== null && (attachFile || keepAudio);
        const done = await transcribeRecording(store ? noteId : null, blob, { filename: `voice-note.${extensionForMime(mime)}`, language: language || undefined, keepAudio });
        setResult(done);
        if (noteId === null || insertText) callbacks.current.onInsertText?.(done.text);
        if (done.attachment || done.audio_attachment) callbacks.current.onTranscribed();
        if (minutesWanted) {
          setWritingMinutes(true);
          try {
            setMinutes((await summarizeMeeting(done.text, language || undefined, minutesRequest.start())).summary);
          } catch (e) {
            if (!isAiStopped(e)) setError(`The text was transcribed, but the meeting minutes failed: ${voiceErrorMessage(e)}`);
          } finally {
            setWritingMinutes(false);
          }
        }
        if (summarize && noteId !== null) {
          try {
            setSummary((await summarizeNote(noteId, accountId, minutesRequest.start())).summary);
          } catch (e) {
            if (!isAiStopped(e)) setError('The transcript was saved, but the AI summary failed.');
          }
        }
      } catch (e) {
        setError(voiceErrorMessage(e));
      } finally {
        setPhase('idle');
      }
    },
    [accountId, attachFile, insertText, keepAudio, language, minutesRequest, minutesWanted, noteId, stopTimerAndStream, summarize],
  );

  const start = async () => {
    setError(null);
    setResult(null);
    setSummary(null);
    setMinutes(null);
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
      stopTimerAndStream();
      setError(voiceErrorMessage(e));
    }
  };

  const stop = () => {
    if (recorder.current && recorder.current.state !== 'inactive') recorder.current.stop();
  };

  const availability = recorderAvailability(status, browserCanRecord);
  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoStart && availability === 'idle' && !autoStarted.current && phase === 'idle') {
      autoStarted.current = true;
      void start();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, availability]);
  if (availability === 'off') return null;

  if (variant === 'bubble') {
    const notice =
      availability === 'unavailable'
        ? 'This browser cannot record audio.'
        : availability === 'not-ready' && status
          ? `Voice notes are switched on, but not ready: ${status.message} (Settings \u2192 Voice notes)`
          : null;
    const message = error ?? notice;
    return (
      <span className="bxe-rec" ref={rootRef} data-testid="voice-recorder-bubble">
        {phase === 'recording' ? (
          <button type="button" onClick={stop} className="bxe-btn bxe-rec-live" title="Stop recording">
            <Square /> Stop · {formatDuration(seconds)}
          </button>
        ) : (
          <button
            type="button"
            onClick={start}
            disabled={phase !== 'idle' || availability !== 'idle'}
            className="bxe-btn"
            title={availability === 'idle' ? `Record your voice; the text is added to ${place}` : (notice ?? 'Voice notes are not available')}
          >
            {phase === 'transcribing' ? <RefreshCw className="animate-spin" /> : <Mic />}
            <span>{phase === 'transcribing' ? 'Transcribing…' : 'Record'}</span>
          </button>
        )}
        <button type="button" className="bxe-btn bxe-caret" aria-label="Voice note options" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <ChevronDown />
        </button>
        {open && (
          <div className="bxe-pop" role="dialog" aria-label="Voice note options" data-testid="voice-popover">
            <label className="bxe-pop-row">
              <span>Spoken language</span>
              <BxSelect aria-label="Spoken language" value={language} onChange={(e) => setLanguage(e.target.value)} disabled={phase !== 'idle'}>
                <option value="">Detect language</option>
                <option value="de">Deutsch</option>
                <option value="en">English</option>
              </BxSelect>
            </label>
            <label className="bxe-pop-check"><input type="checkbox" checked={minutesWanted} disabled={phase !== 'idle'} onChange={(e) => setMinutesWanted(e.target.checked)} /> Write meeting minutes</label>
            {noteId !== null ? (
              <>
                <label className="bxe-pop-check"><input type="checkbox" checked={insertText} disabled={phase !== 'idle'} onChange={(e) => setInsertText(e.target.checked)} /> Add the text to the note</label>
                <label className="bxe-pop-check"><input type="checkbox" checked={attachFile} disabled={phase !== 'idle'} onChange={(e) => setAttachFile(e.target.checked)} /> Keep as transcript file</label>
                <label className="bxe-pop-check"><input type="checkbox" checked={keepAudio} disabled={phase !== 'idle'} onChange={(e) => setKeepAudio(e.target.checked)} /> Keep the audio file</label>
                <label className="bxe-pop-check"><input type="checkbox" checked={summarize} disabled={phase !== 'idle'} onChange={(e) => setSummarize(e.target.checked)} /> Summarize afterwards</label>
              </>
            ) : (
              <p className="bxe-pop-note">The text is added to the note.</p>
            )}
            {phase === 'transcribing' && <p className="bxe-pop-note">Transcribing on this computer, a long recording can take a minute.</p>}
            {message && <p className={`bxe-pop-note ${error ? 'is-error' : ''}`}>{message}</p>}
            {result && (
              <div data-testid="voice-result" className="bxe-pop-note">
                <b>{noteId === null || insertText ? 'Added to the note text' : 'Transcribed'}</b>
                {result.attachment && <> · saved as <i>{result.attachment.original_filename}</i></>}
                <p className="bxe-pop-text">{result.text}</p>
              </div>
            )}
            {minutesWanted && <p className="bxe-pop-note"><AiModelPill feature="meeting_summary" /></p>}
            {writingMinutes && <div className="ai-wait-stack"><AiBubbles variant="field" label="Writing the meeting minutes" /><AiStopButton onStop={minutesRequest.stop} title="Stop the minutes. The transcript stays." /></div>}
            {minutes && (
              <div data-testid="voice-minutes" className="bxe-pop-note">
                <b>Meeting minutes</b>
                <p className="bxe-pop-text">{minutes}</p>
                <button type="button" className="bxe-btn" onClick={() => { callbacks.current.onInsertText?.(`## Meeting minutes\n\n${minutes}`); setMinutes(null); }}>Add to the note</button>
              </div>
            )}
            {summary && (
              <div data-testid="voice-summary" className="bxe-pop-note">
                <b>AI summary (not saved)</b>
                <p className="bxe-pop-text">{summary}</p>
              </div>
            )}
          </div>
        )}
      </span>
    );
  }

  if (variant === 'compact') {
    const notice =
      availability === 'unavailable'
        ? 'This browser cannot record audio.'
        : availability === 'not-ready' && status
          ? `Voice notes are switched on, but not ready: ${status.message} (Settings \u2192 Voice notes)`
          : null;
    const message = error ?? notice;
    const showPopover = phase === 'transcribing' || !!message || !!result || !!summary;
    return (
      <span className="relative inline-flex items-center gap-1" data-testid="voice-recorder-compact">
        {phase === 'recording' ? (
          <button type="button" onClick={stop} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 animate-pulse" title="Stop recording">
            <Square className="w-3.5 h-3.5" /> Stop · {formatDuration(seconds)}
          </button>
        ) : (
          <button
            type="button"
            onClick={start}
            disabled={phase !== 'idle' || availability !== 'idle'}
            title={availability === 'idle' ? `Record your voice; the text is added to ${place}` : (notice ?? 'Voice notes are not available')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-apple-gray-300 text-apple-gray-700 hover:bg-apple-gray-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {phase === 'transcribing' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Mic className="w-3.5 h-3.5" />}
            {phase === 'transcribing' ? 'Transcribing…' : 'Record'}
          </button>
        )}
        <BxSelect
          aria-label="Spoken language"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          disabled={phase !== 'idle'}
          className="text-xs border border-apple-gray-300 rounded px-1 py-1 bg-surface"
        >
          <option value="">Auto</option>
          <option value="de">DE</option>
          <option value="en">EN</option>
        </BxSelect>
        {showPopover && (
          <div className="absolute right-0 top-full mt-1 z-20 w-72 rounded-lg border border-apple-gray-200 bg-surface shadow-lg p-2 text-xs text-apple-gray-700" role="status" data-testid="voice-popover">
            {(result || summary || error) && (
              <button type="button" onClick={() => { setResult(null); setSummary(null); setError(null); }} className="absolute right-1 top-1 p-0.5 rounded hover:bg-apple-gray-100" aria-label="Dismiss">
                <X className="w-3 h-3" />
              </button>
            )}
            {phase === 'transcribing' && <p>Transcribing on this computer, a long recording can take a minute.</p>}
            {message && <p className={error ? 'text-red-700' : ''}>{message}</p>}
            {result && (
              <div data-testid="voice-result">
                <p className="font-medium">Added to {place}</p>
                <p className="whitespace-pre-wrap text-apple-gray-800 line-clamp-4 mt-1">{result.text}</p>
              </div>
            )}
          </div>
        )}
      </span>
    );
  }

  return (
    <div className="rounded-lg border border-apple-gray-300 bg-apple-gray-50 px-3 py-2 text-xs" data-testid="voice-recorder">
      <div className="flex flex-wrap items-center gap-3">
        {phase === 'recording' ? (
          <button type="button" onClick={stop} className="px-3 py-1.5 text-sm font-semibold bg-red-600 text-white rounded-md hover:bg-red-700 flex items-center gap-2 animate-pulse">
            <Square className="w-3.5 h-3.5" /> Stop · {formatDuration(seconds)}
          </button>
        ) : (
          <button
            type="button"
            onClick={start}
            disabled={phase !== 'idle' || availability !== 'idle'}
            className="px-3 py-1.5 text-sm font-semibold bg-black text-white rounded-md hover:bg-gray-800 transition-colors disabled:opacity-50 flex items-center gap-2"
          >
            {phase === 'transcribing' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
            {phase === 'transcribing' ? 'Transcribing…' : 'Record voice note'}
          </button>
        )}
        <BxSelect
          aria-label="Spoken language"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          disabled={phase !== 'idle'}
          className="text-xs border border-apple-gray-300 rounded px-1 py-0.5 bg-surface"
        >
          <option value="">Detect language</option>
          <option value="de">Deutsch</option>
          <option value="en">English</option>
        </BxSelect>
        {noteId !== null && (
          <>
            <label className="inline-flex items-center gap-1 text-apple-gray-700 cursor-pointer">
              <input type="checkbox" checked={insertText} disabled={phase !== 'idle'} onChange={(e) => setInsertText(e.target.checked)} /> Add the text to the note
            </label>
            <label className="inline-flex items-center gap-1 text-apple-gray-700 cursor-pointer">
              <input type="checkbox" checked={attachFile} disabled={phase !== 'idle'} onChange={(e) => setAttachFile(e.target.checked)} /> Keep as transcript file
            </label>
            <label className="inline-flex items-center gap-1 text-apple-gray-700 cursor-pointer">
              <input type="checkbox" checked={keepAudio} disabled={phase !== 'idle'} onChange={(e) => setKeepAudio(e.target.checked)} /> Keep the audio file
            </label>
            <label className="inline-flex items-center gap-1 text-apple-gray-700 cursor-pointer">
              <input type="checkbox" checked={summarize} disabled={phase !== 'idle'} onChange={(e) => setSummarize(e.target.checked)} /> Summarize afterwards
            </label>
          </>
        )}
        <label className="inline-flex items-center gap-1 text-apple-gray-700 cursor-pointer">
          <input type="checkbox" checked={minutesWanted} disabled={phase !== 'idle'} onChange={(e) => setMinutesWanted(e.target.checked)} /> Write meeting minutes
        </label>
        {minutesWanted && <AiModelPill feature="meeting_summary" />}
        {noteId === null && <span className="text-apple-gray-500">The text is added to the note.</span>}
      </div>

      {availability === 'unavailable' && <p className="mt-1 text-apple-gray-600">This browser cannot record audio.</p>}
      {availability === 'not-ready' && status && (
        <p className="mt-1 text-apple-gray-600" data-testid="voice-not-ready">
          Voice notes are switched on, but not ready: {status.message} (Settings → Voice notes)
        </p>
      )}
      {phase === 'transcribing' && <p className="mt-1 text-apple-gray-600">Transcribing on this computer, a long recording can take a minute.</p>}
      {error && <p className="mt-1 text-red-700">{error}</p>}
      {result && (
        <div className="mt-2 space-y-1" data-testid="voice-result">
          <p className="text-apple-gray-700">
            {noteId === null || insertText ? 'Added to the note text' : 'Transcribed'}
            {result.attachment && (
              <>
                {noteId === null || insertText ? ', and ' : ': '}saved as the transcript attachment <span className="font-medium">{result.attachment.original_filename}</span>
                {result.audio_kept ? ' (audio kept)' : ''}. The AI summary reads it
              </>
            )}
            {result.attachment || noteId === null || insertText ? '.' : ' (nothing was stored).'}
            {noteId !== null && insertText ? ' Save the note to keep the text.' : ''}
          </p>
          <p className="whitespace-pre-wrap text-apple-gray-800 line-clamp-5">{result.text}</p>
        </div>
      )}
      {writingMinutes && <div className="ai-wait-stack"><AiBubbles variant="field" label="Writing the meeting minutes" /><AiStopButton onStop={minutesRequest.stop} title="Stop the minutes. The transcript stays." /></div>}
      {minutes && (
        <div className="mt-2" data-testid="voice-minutes">
          <p className="font-medium text-apple-gray-700">Meeting minutes (local model, not saved until you add them to the note and save)</p>
          <p className="whitespace-pre-wrap text-apple-gray-800">{minutes}</p>
          <button type="button" className="mt-1 px-2 py-1 text-xs font-semibold border border-apple-gray-300 rounded-md hover:bg-apple-gray-100" onClick={() => { callbacks.current.onInsertText?.(`## Meeting minutes\n\n${minutes}`); setMinutes(null); }}>Add to the note</button>
        </div>
      )}
      {summary && (
        <div className="mt-2" data-testid="voice-summary">
          <p className="font-medium text-apple-gray-700">AI summary (not saved, open the summary on the note to keep working with it)</p>
          <p className="whitespace-pre-wrap text-apple-gray-800">{summary}</p>
        </div>
      )}
    </div>
  );
}

export default VoiceRecorder;
