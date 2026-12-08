import { appStorage } from '../../utils/storage';
/**
 * Hand-written lines the Bubbler says now and then (never generated), and the
 * timing rules for when it may say something. Pure, so it can be tested.
 */
export const NUDGE_LINES: readonly string[] = [
  'Hej! I want to help you. Give me something to do!',
  "Psst… I've read all your notes. Ask me anything.",
  'Blub blub. Still here, still bubbly.',
  'Need a summary? I promise to keep it short.',
  'I could draft that follow-up for you. Just saying.',
  'Bored bubble here. Got a question?',
  'Want me to find what you wrote last month?',
  'I float, therefore I am. Also: I help.',
  'Tap me before your coffee gets cold.',
  'Your accounts called. They miss you. Ask me what changed.',
  'I do meeting prep. And I never complain.',
  'One question a day keeps the chaos away.',
];

export const NUDGE_MOVES = ['nudge-left', 'nudge-up', 'jump', 'freeze', 'wobble'] as const;
export type NudgeMove = (typeof NUDGE_MOVES)[number];

/** First hint after 4–7 minutes, then every 12–25 minutes; a little move every 3–6 minutes. */
export const FIRST_LINE_MS: [number, number] = [4 * 60_000, 7 * 60_000];
export const NEXT_LINE_MS: [number, number] = [12 * 60_000, 25 * 60_000];
export const MOVE_MS: [number, number] = [3 * 60_000, 6 * 60_000];
/** Quiet for this long after the person typed or clicked. */
export const QUIET_AFTER_INPUT_MS = 20_000;

export function randomBetween([min, max]: [number, number], rnd: () => number = Math.random): number {
  return Math.round(min + (max - min) * rnd());
}

/** The next line, never the same as the last one. */
export function pickLine(last: string | null, rnd: () => number = Math.random): string {
  const pool = NUDGE_LINES.filter((l) => l !== last);
  return pool[Math.floor(rnd() * pool.length) % pool.length];
}

export function pickMove(rnd: () => number = Math.random): NudgeMove {
  return NUDGE_MOVES[Math.floor(rnd() * NUDGE_MOVES.length) % NUDGE_MOVES.length];
}

export interface QuietState {
  now: number;
  lastInputAt: number;
  hidden: boolean;        // tab in the background
  dialogOpen: boolean;    // a modal, the editor or the Bubbler panel is open
  typing: boolean;        // focus in an input, textarea or editor
}

/** True when the Bubbler must stay still: rules from the owner and common sense. */
export function shouldStayQuiet(s: QuietState): boolean {
  return s.hidden || s.dialogOpen || s.typing || s.now - s.lastInputAt < QUIET_AFTER_INPUT_MS;
}

export const NUDGES_KEY = 'bubbler-nudges';
export function nudgesEnabled(): boolean {
  try { return appStorage.getItem(NUDGES_KEY) !== 'off'; } catch { return true; }
}
export function setNudgesEnabled(on: boolean): void {
  try { appStorage.setItem(NUDGES_KEY, on ? 'on' : 'off'); } catch { /* ignore */ }
}
