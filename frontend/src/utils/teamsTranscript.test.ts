import { describe, expect, it } from 'vitest';
import { parseTranscript, transcriptTitle, transcriptToNote } from './teamsTranscript';

const VTT = `WEBVTT

0f1e/12-0
00:00:01.200 --> 00:00:04.000
<v Priya Raman>Good morning everyone.</v>

0f1e/13-0
00:00:04.100 --> 00:00:06.000
<v Priya Raman>Let's start with the sizing.</v>

0f1e/14-0
00:01:10.000 --> 00:01:12.500
<v Jonas Weber>The sizing is ready.</v>
`;

describe('Teams transcripts', () => {
  it('merges consecutive cues of one speaker and keeps the start time', () => {
    expect(parseTranscript(VTT)).toEqual([
      { speaker: 'Priya Raman', start: '00:00:01', text: "Good morning everyone. Let's start with the sizing." },
      { speaker: 'Jonas Weber', start: '00:01:10', text: 'The sizing is ready.' },
    ]);
  });

  it('reads text copied from the Teams transcript pane', () => {
    const copied = 'Priya Raman   0:05\nGood morning.\nShall we start?\nJonas Weber   1:10\nYes.';
    expect(parseTranscript(copied).map((t) => [t.speaker, t.start, t.text])).toEqual([
      ['Priya Raman', '00:00:05', 'Good morning. Shall we start?'],
      ['Jonas Weber', '00:01:10', 'Yes.'],
    ]);
  });

  it('builds the note text and a title', () => {
    const note = transcriptToNote(parseTranscript(VTT));
    expect(note).toContain('## Participants\n\n- Priya Raman\n- Jonas Weber');
    expect(note).toContain('**Jonas Weber** (00:01:10): The sizing is ready.');
    expect(transcriptTitle('Weekly sync-Transcript.vtt')).toBe('Weekly sync');
    expect(transcriptTitle(null)).toBe('Teams meeting');
  });
});
