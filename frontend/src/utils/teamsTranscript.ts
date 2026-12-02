/**
 * Microsoft Teams meeting transcripts (.vtt from "Download transcript", or the plain text you copy from Teams)
 * turned into a note: one line per speaker turn, consecutive cues of the same speaker merged, timestamps kept as
 * HH:MM:SS at the start of each turn. Runs in the browser; nothing is sent anywhere.
 */

export interface TranscriptTurn {
  speaker: string;
  start: string;
  text: string;
}

const CUE_TIME = /^(\d{1,2}:)?\d{2}:\d{2}[.,]\d{3}\s+-->\s+(\d{1,2}:)?\d{2}:\d{2}[.,]\d{3}/;

function hms(stamp: string): string {
  const parts = stamp.split(/[.,]/)[0].split(':');
  while (parts.length < 3) parts.unshift('00');
  return parts.map((p) => p.padStart(2, '0')).join(':');
}

/** Parse WebVTT (`<v Name>text</v>` voices) or plain "Name  0:01\ntext" / "Name: text" lines. */
export function parseTranscript(raw: string): TranscriptTurn[] {
  const text = raw.replace(/\r\n?/g, '\n').replace(/^﻿/, '');
  const turns: TranscriptTurn[] = [];
  const push = (speaker: string, start: string, said: string) => {
    const clean = said.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const last = turns[turns.length - 1];
    const who = speaker.trim() || 'Unknown';
    if (last && last.speaker === who) last.text = `${last.text} ${clean}`;
    else turns.push({ speaker: who, start, text: clean });
  };

  if (/^WEBVTT/.test(text.trimStart())) {
    for (const block of text.split(/\n{2,}/)) {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      const t = lines.findIndex((l) => CUE_TIME.test(l));
      if (t < 0) continue;
      const start = hms(lines[t].split('-->')[0].trim());
      const body = lines.slice(t + 1).join(' ');
      const voice = body.match(/<v\s+([^>]+)>/);
      if (voice) {
        push(voice[1], start, body.replace(/<v\s+[^>]+>/g, '').replace(/<\/v>/g, ''));
      } else {
        const colon = body.match(/^([^:]{2,60}):\s+(.*)$/);
        push(colon ? colon[1] : 'Unknown', start, colon ? colon[2] : body);
      }
    }
    return turns;
  }

  // Copied from the Teams transcript pane: "Name   0:05" on one line, what was said on the next lines.
  const lines = text.split('\n');
  let speaker = '';
  let start = '';
  let buf: string[] = [];
  const flush = () => { if (buf.length) push(speaker || 'Unknown', start, buf.join(' ')); buf = []; };
  for (const line of lines) {
    const head = line.match(/^\s*(.{2,60}?)\s{2,}(\d{1,2}:\d{2}(?::\d{2})?)\s*$/) ?? line.match(/^\s*(.{2,60}?)\s+(\d{1,2}:\d{2}(?::\d{2})?)\s*$/);
    const colon = line.match(/^\s*([A-ZÄÖÜ][^:]{1,59}):\s+(.+)$/);
    if (head && !/[.!?]$/.test(head[1])) { flush(); speaker = head[1]; start = hms(head[2] + '.000'); }
    else if (colon) { flush(); speaker = colon[1]; start = ''; buf.push(colon[2]); }
    else if (line.trim()) buf.push(line.trim());
  }
  flush();
  return turns;
}

/** Note text: who took part, then the transcript as one line per turn. */
export function transcriptToNote(turns: TranscriptTurn[]): string {
  const speakers = [...new Set(turns.map((t) => t.speaker))].filter((s) => s !== 'Unknown');
  const out: string[] = [];
  if (speakers.length) out.push('## Participants', '', ...speakers.map((s) => `- ${s}`), '');
  out.push('## Transcript', '');
  for (const t of turns) out.push(`**${t.speaker}**${t.start ? ` (${t.start})` : ''}: ${t.text}`, '');
  return out.join('\n').trim() + '\n';
}

/** A title from the file name ("Weekly sync - Transcript.vtt" -> "Weekly sync"). */
export function transcriptTitle(fileName?: string | null): string {
  const base = (fileName ?? '').replace(/\.[^.]+$/, '').replace(/[-_ ]*transcript[-_ ]*/i, ' ').replace(/[_]+/g, ' ').trim();
  return base ? base.slice(0, 80) : 'Teams meeting';
}
