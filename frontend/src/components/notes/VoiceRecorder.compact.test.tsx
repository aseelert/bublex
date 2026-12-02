import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const status = { enabled: true, ready: true, message: '' };
const getVoiceStatus = vi.fn();
const transcribeRecording = vi.fn();
vi.mock('../../services/api', () => ({
  getVoiceStatus: (...a: unknown[]) => getVoiceStatus(...a),
  transcribeRecording: (...a: unknown[]) => transcribeRecording(...a),
  summarizeNote: vi.fn(),
}));

import VoiceRecorder from './VoiceRecorder';

class FakeRecorder {
  static isTypeSupported() { return true; }
  state = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_stream: unknown, _options?: unknown) {}
  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['audio'], { type: 'audio/webm' }) });
    this.onstop?.();
  }
}

beforeEach(() => {
  getVoiceStatus.mockResolvedValue(status);
  transcribeRecording.mockResolvedValue({ text: 'Call Dana about the budget', attachment: null, audio_attachment: null, audio_kept: false });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } });
  (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeRecorder;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('VoiceRecorder (compact, in the activity editor row)', () => {
  it('is a small Record button and nothing else when voice notes are off', async () => {
    getVoiceStatus.mockResolvedValue({ enabled: false, ready: false, message: '' });
    const { container } = render(<VoiceRecorder variant="compact" noteId={null} accountId={1} place="the description" onTranscribed={() => undefined} />);
    await waitFor(() => expect(getVoiceStatus).toHaveBeenCalled());
    expect(container.querySelector('[data-testid="voice-recorder-compact"]')).toBeNull();
  });

  it('records, transcribes and hands the text to the editor', async () => {
    const onInsertText = vi.fn();
    render(<VoiceRecorder variant="compact" noteId={null} accountId={1} place="the description" onTranscribed={() => undefined} onInsertText={onInsertText} />);
    const record = await screen.findByRole('button', { name: /record/i });
    await waitFor(() => expect((record as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(record);
    const stop = await screen.findByRole('button', { name: /stop/i });
    fireEvent.click(stop);
    await waitFor(() => expect(onInsertText).toHaveBeenCalledWith('Call Dana about the budget'));
    // nothing is stored on the server for an activity: no note id is sent
    expect(transcribeRecording.mock.calls[0][0]).toBeNull();
    expect(await screen.findByText(/Added to the description/)).toBeTruthy();
  });

  it('explains why it cannot record when the speech model is missing', async () => {
    getVoiceStatus.mockResolvedValue({ enabled: true, ready: false, message: 'Install faster-whisper' });
    render(<VoiceRecorder variant="compact" noteId={null} accountId={1} place="the description" onTranscribed={() => undefined} />);
    const record = (await screen.findByRole('button', { name: /record/i })) as HTMLButtonElement;
    await waitFor(() => expect(record.disabled).toBe(true));
    expect(record.title).toContain('Install faster-whisper');
  });
});
