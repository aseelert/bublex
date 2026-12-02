import { describe, expect, it } from 'vitest';
import { extensionForMime, formatDuration, pickRecorderMimeType, recorderAvailability, voiceErrorMessage, appendTranscript } from './voiceUtils';

describe('pickRecorderMimeType', () => {
  it('prefers webm/opus, falls back to mp4 on Safari, null when nothing works', () => {
    expect(pickRecorderMimeType(() => true)).toBe('audio/webm;codecs=opus');
    expect(pickRecorderMimeType((t) => t === 'audio/mp4')).toBe('audio/mp4');
    expect(pickRecorderMimeType(() => false)).toBeNull();
  });
});

describe('extensionForMime', () => {
  it('maps recorded types to file extensions', () => {
    expect(extensionForMime('audio/webm;codecs=opus')).toBe('webm');
    expect(extensionForMime('audio/mp4')).toBe('m4a');
    expect(extensionForMime('audio/ogg;codecs=opus')).toBe('ogg');
    expect(extensionForMime('')).toBe('webm');
  });
});

describe('formatDuration', () => {
  it('formats minutes and hours', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(75)).toBe('1:15');
    expect(formatDuration(3725)).toBe('1:02:05');
    expect(formatDuration(-3)).toBe('0:00');
  });
});

describe('recorderAvailability', () => {
  it('hides the recorder while the feature is off', () => {
    expect(recorderAvailability(null, true)).toBe('off');
    expect(recorderAvailability({ enabled: false, ready: true }, true)).toBe('off');
  });
  it('explains an unsupported browser and a missing package or model', () => {
    expect(recorderAvailability({ enabled: true, ready: true }, false)).toBe('unavailable');
    expect(recorderAvailability({ enabled: true, ready: false }, true)).toBe('not-ready');
    expect(recorderAvailability({ enabled: true, ready: true }, true)).toBe('idle');
  });
});

describe('voiceErrorMessage', () => {
  it('uses the backend detail, then known microphone errors', () => {
    expect(voiceErrorMessage({ response: { data: { detail: 'Install the optional package' } } })).toBe('Install the optional package');
    expect(voiceErrorMessage({ name: 'NotAllowedError' })).toContain('denied');
    expect(voiceErrorMessage(new Error('x'))).toContain('backend');
  });
});

describe('appendTranscript', () => {
  it('adds the text after a blank line, or uses it as the text', () => {
    expect(appendTranscript('', 'Call Dana')).toBe('Call Dana');
    expect(appendTranscript('   ', 'Call Dana')).toBe('Call Dana');
    expect(appendTranscript('Prepare the offer.', 'Call Dana')).toBe('Prepare the offer.\n\nCall Dana');
    expect(appendTranscript('Prepare the offer.\n\n', '  Call Dana  ')).toBe('Prepare the offer.\n\nCall Dana');
  });
  it('leaves the text alone when nothing was said', () => {
    expect(appendTranscript('Keep me', '   ')).toBe('Keep me');
  });
});
