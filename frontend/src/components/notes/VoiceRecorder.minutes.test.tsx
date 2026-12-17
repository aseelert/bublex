import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const getVoiceStatus = vi.fn();
const transcribeRecording = vi.fn();
const summarizeMeeting = vi.fn();
vi.mock('../../services/api', () => ({
  getVoiceStatus: (...a: unknown[]) => getVoiceStatus(...a),
  transcribeRecording: (...a: unknown[]) => transcribeRecording(...a),
  summarizeNote: vi.fn(),
  summarizeMeeting: (...a: unknown[]) => summarizeMeeting(...a),
}));
vi.mock('../common/AiModelPill', () => ({ default: ({ feature }: { feature: string }) => <span data-testid="pill">{feature}</span> }));

import VoiceRecorder from './VoiceRecorder';

class FakeRecorder {
  static isTypeSupported() { return true; }
  state = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['audio'], { type: 'audio/webm' }) });
    this.onstop?.();
  }
}

beforeEach(() => {
  getVoiceStatus.mockResolvedValue({ enabled: true, ready: true, message: '' });
  transcribeRecording.mockResolvedValue({ text: 'We agree on Friday', attachment: null, audio_attachment: null, audio_kept: false });
  summarizeMeeting.mockResolvedValue({ summary: '## Summary\nFriday it is.', model: 'llama' });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } });
  (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeRecorder;
});
afterEach(() => vi.clearAllMocks());

describe('VoiceRecorder meeting minutes', () => {
  it('writes minutes with the local model and adds them to the note on click', async () => {
    const onInsertText = vi.fn();
    render(<VoiceRecorder noteId={null} accountId={1} onTranscribed={() => undefined} onInsertText={onInsertText} />);
    fireEvent.click(await screen.findByLabelText(/write meeting minutes/i));
    expect(screen.getByTestId('pill').textContent).toBe('meeting_summary');
    const record = await screen.findByRole('button', { name: /record voice note/i });
    await waitFor(() => expect((record as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(record);
    fireEvent.click(await screen.findByRole('button', { name: /stop/i }));
    expect(await screen.findByTestId('voice-minutes')).toBeTruthy();
    expect(summarizeMeeting).toHaveBeenCalledWith('We agree on Friday', undefined, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole('button', { name: /add to the note/i }));
    expect(onInsertText).toHaveBeenLastCalledWith('## Meeting minutes\n\n## Summary\nFriday it is.');
  });

  it('does not ask for minutes unless ticked', async () => {
    render(<VoiceRecorder noteId={null} accountId={1} onTranscribed={() => undefined} onInsertText={() => undefined} />);
    const record = await screen.findByRole('button', { name: /record voice note/i });
    await waitFor(() => expect((record as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(record);
    fireEvent.click(await screen.findByRole('button', { name: /stop/i }));
    await waitFor(() => expect(transcribeRecording).toHaveBeenCalled());
    expect(summarizeMeeting).not.toHaveBeenCalled();
  });
});
