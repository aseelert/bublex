/**
 * Voice Notes Settings Section
 * ============================
 *
 * Switch for the `voice_notes` feature and the state of the optional local transcription: is the
 * faster-whisper package installed, is the speech model on this computer, which model, and exactly what
 * to run if something is missing. Bublex never installs the package or downloads the model itself.
 */
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, MinusCircle, RefreshCw } from 'lucide-react';
import { SectionHeader } from './SectionHeader';
import { getVoiceStatus, setFeatureFlag } from '../../../services/api';
import type { VoiceStatus } from '../../../types';

interface VoiceNotesSectionProps {
  onMessage: (message: { type: 'success' | 'error'; text: string }) => void;
}

function StateRow({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  const Icon = ok ? CheckCircle2 : MinusCircle;
  return (
    <div className="bx-cs-row bx-cs-state flex items-start gap-2">
      <Icon className={`w-4 h-4 mt-0.5 flex-shrink-0 ${ok ? 'text-success-dark' : 'text-apple-gray-400'}`} />
      <div>
        <p className="text-sm font-medium text-apple-gray-800">
          {label}: {ok ? 'installed' : 'not installed'}
        </p>
        <p className="text-xs text-apple-gray-500">{detail}</p>
      </div>
    </div>
  );
}

export function VoiceNotesSection({ onMessage }: VoiceNotesSectionProps) {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await getVoiceStatus());
    } catch (error) {
      console.error('Failed to load voice status:', error);
      onMessage({ type: 'error', text: 'Failed to load the voice notes status.' });
    }
  }, [onMessage]);

  useEffect(() => {
    load();
  }, [load]);

  const toggle = async () => {
    if (!status) return;
    setBusy(true);
    try {
      await setFeatureFlag('voice_notes', !status.enabled);
      await load();
    } catch {
      onMessage({ type: 'error', text: 'Failed to change the voice notes setting.' });
    } finally {
      setBusy(false);
    }
  };

  if (!status) {
    return (
      <div className="space-y-6">
        <SectionHeader title="Voice notes" description="Record in the note editor and transcribe on this computer." />
        <RefreshCw className="w-5 h-5 animate-spin text-apple-gray-400" />
      </div>
    );
  }

  const card = 'bx-cs-card bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5';
  const code = 'block bg-apple-gray-100 rounded px-3 py-2 text-xs font-mono text-apple-gray-800 whitespace-pre-wrap break-all select-all';

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Voice notes"
        badge={
          <span className={`bx-cs-pill ${status.ready ? 'is-on' : 'is-off'}`}>
            <span className="bx-cs-dot" />
            {status.ready ? 'Ready, runs locally' : status.enabled ? 'Setup needed' : 'Off'}
          </span>
        }
        description="Record a voice note in the note editor; it is transcribed on this computer with faster-whisper and attached to the note as a transcript. Nothing is sent to an outside service."
      />

      <div className="bx-cs-board space-y-6">
      <div className={`${card} bx-cs-c7`}>
        <h3 id="sc-recording" className="bx-cs-h3 text-base font-semibold text-apple-gray-900 mb-3">Recording</h3>
        <div className="bx-cs-row flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-apple-gray-700">Voice notes</p>
            <p className="text-xs text-apple-gray-500">Off by default. When on, the note editor shows a Record button in the Attachments block.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={status.enabled}
            aria-label="Voice notes"
            disabled={busy}
            onClick={toggle}
            className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${status.enabled ? 'bg-apple-blue-600' : 'bg-apple-gray-300'}`}
          >
            <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${status.enabled ? 'translate-x-6' : 'translate-x-1'}`} />
          </button>
        </div>
        <div className="bx-cs-row bx-cs-kv">
          <div><p className="text-sm font-medium text-apple-gray-700">Speech model</p><p className="text-xs text-apple-gray-500">Set with VOICE_WHISPER_MODEL before starting the backend.</p></div>
          <span className="bx-cs-chip">{status.model}</span>
        </div>
        <div className="bx-cs-row bx-cs-kv">
          <div><p className="text-sm font-medium text-apple-gray-700">Device</p><p className="text-xs text-apple-gray-500">Where transcription runs.</p></div>
          <span className="bx-cs-chip">{status.device}</span>
        </div>
        <div className="bx-cs-row bx-cs-kv">
          <div><p className="text-sm font-medium text-apple-gray-700">Largest recording</p><p className="text-xs text-apple-gray-500">Longer recordings are refused.</p></div>
          <span className="bx-cs-chip">{status.max_audio_mb} MB</span>
        </div>
      </div>

      <div className={`${card} bx-cs-c5`} data-testid="voice-status">
        <h3 id="sc-local-transcription" className="text-base font-semibold text-apple-gray-900 mb-3">Local transcription</h3>
        <div className="space-y-3">
          <StateRow
            ok={status.installed}
            label="faster-whisper"
            detail={status.installed ? `Version ${status.package_version ?? 'unknown'}, device ${status.device}.` : 'The optional package is not in the backend environment.'}
          />
          <StateRow
            ok={status.model_installed}
            label={`Speech model “${status.model}”`}
            detail={status.model_installed ? 'Found on this computer.' : 'Not on this computer. Bublex never downloads it by itself.'}
          />
        </div>
        <p className={`mt-4 text-sm ${status.ready ? 'text-success-dark' : 'text-apple-gray-700'}`}>{status.ready ? 'Ready: transcription runs locally.' : status.message}</p>

        {!status.installed && (
          <div className="mt-3 space-y-1">
            <p className="text-xs font-medium text-apple-gray-700">1. Install the package, then restart the backend</p>
            <code className={code}>{status.install_command}</code>
          </div>
        )}
        {!status.model_installed && (
          <div className="mt-3 space-y-1">
            <p className="text-xs font-medium text-apple-gray-700">{status.installed ? '1' : '2'}. Download the model once (needs internet for this one step)</p>
            <code className={code}>{status.download_command}</code>
            <p className="text-xs text-apple-gray-500">
              Use another model by setting <code>VOICE_WHISPER_MODEL</code> (tiny, base, small, medium, large-v3) before starting the backend. Recordings up to {status.max_audio_mb} MB are accepted.
            </p>
          </div>
        )}
        <button type="button" onClick={load} className="bx-cs-soft mt-4 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-apple-gray-100 text-apple-gray-800 text-sm font-medium hover:bg-apple-gray-200">
          <RefreshCw className="w-4 h-4" /> Check again
        </button>
      </div>
      </div>
    </div>
  );
}

export default VoiceNotesSection;
