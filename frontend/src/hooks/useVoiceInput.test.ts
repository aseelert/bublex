import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getVoiceStatus = vi.fn();
const transcribeRecording = vi.fn();
vi.mock('../services/api/voice.api', () => ({
  getVoiceStatus: (...a: unknown[]) => getVoiceStatus(...a),
  transcribeRecording: (...a: unknown[]) => transcribeRecording(...a),
}));

import { useVoiceInput } from './useVoiceInput';

class FakeRecorder {
  static isTypeSupported = () => true;
  state = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() { this.state = 'recording'; this.ondataavailable?.({ data: new Blob(['abc'], { type: 'audio/webm' }) }); }
  stop() { this.state = 'inactive'; this.onstop?.(); }
}

beforeEach(() => {
  getVoiceStatus.mockResolvedValue({ enabled: true, ready: true, message: 'Ready' });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } });
  (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeRecorder;
});
afterEach(() => { vi.clearAllMocks(); });

describe('useVoiceInput', () => {
  it('records, transcribes without a note and hands the text over', async () => {
    transcribeRecording.mockResolvedValue({ text: '  Create an activity  ' });
    const onText = vi.fn();
    const { result } = renderHook(() => useVoiceInput(onText, 'en'));
    await waitFor(() => expect(result.current.availability).toBe('idle'));
    await act(async () => { await result.current.start(); });
    expect(result.current.phase).toBe('recording');
    await act(async () => { result.current.stop(); });
    await waitFor(() => expect(onText).toHaveBeenCalledWith('Create an activity'));
    expect(transcribeRecording.mock.calls[0][0]).toBeNull(); // nothing stored on the server
    expect(transcribeRecording.mock.calls[0][2].language).toBe('en');
    expect(result.current.phase).toBe('idle');
  });

  it('says so when no speech was found and when the request fails', async () => {
    transcribeRecording.mockResolvedValueOnce({ text: '   ' });
    const { result } = renderHook(() => useVoiceInput(vi.fn()));
    await waitFor(() => expect(result.current.availability).toBe('idle'));
    await act(async () => { await result.current.start(); });
    await act(async () => { result.current.stop(); });
    await waitFor(() => expect(result.current.error).toBe('No speech was found.'));
    transcribeRecording.mockRejectedValueOnce({ response: { data: { detail: 'The speech model is not installed.' } } });
    await act(async () => { await result.current.start(); });
    await act(async () => { result.current.stop(); });
    await waitFor(() => expect(result.current.error).toBe('The speech model is not installed.'));
  });

  it('can discard a recording without transcribing it', async () => {
    const { result } = renderHook(() => useVoiceInput(vi.fn()));
    await waitFor(() => expect(result.current.availability).toBe('idle'));
    await act(async () => { await result.current.start(); });
    act(() => result.current.cancel());
    expect(result.current.phase).toBe('idle');
    expect(transcribeRecording).not.toHaveBeenCalled();
  });

  it('is off when the voice feature is off', async () => {
    getVoiceStatus.mockResolvedValue({ enabled: false, ready: false, message: 'off' });
    const { result } = renderHook(() => useVoiceInput(vi.fn()));
    await waitFor(() => expect(getVoiceStatus).toHaveBeenCalled());
    expect(result.current.availability).toBe('off');
  });
});
