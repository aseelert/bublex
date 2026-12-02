/**
 * Pastel name avatars of the Bubble layout: a soft background with dark initials,
 * the same colour for the same name everywhere (as in the mockup: sky, peach,
 * mint, lilac, butter …). Other layouts keep their saturated avatars.
 */
const LIGHT: Array<[string, string]> = [
  ['#DDEBFB', '#245A9E'], // sky
  ['#FCE3DA', '#B2482A'], // peach
  ['#DDF3E8', '#1F7A4D'], // mint
  ['#ECE5FB', '#5B3FA8'], // lilac
  ['#FBF0C9', '#8A6512'], // butter
  ['#FBE1E6', '#A8325A'], // rose
  ['#DFF2F4', '#1D6A73'], // teal
  ['#EEEDFD', '#3730A3'], // indigo
];
const DARK: Array<[string, string]> = [
  ['#172C45', '#8CBEF5'],
  ['#3A2119', '#F4A68C'],
  ['#183528', '#7FD8AA'],
  ['#2A2245', '#C3B0FA'],
  ['#352C14', '#F1CF73'],
  ['#3A1B27', '#F3A3BD'],
  ['#14313A', '#86D3DC'],
  ['#2A2850', '#C9C6FF'],
];

export function nameHash(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h;
}

/** Background and text colour for a name; `dark` picks the dark-mode pair. */
export function pastelAvatar(name: string, dark = false): { background: string; color: string } {
  const pairs = dark ? DARK : LIGHT;
  const [background, color] = pairs[nameHash(name.trim().toLowerCase()) % pairs.length];
  return { background, color };
}

/** True while the Bubble layout is active (read from <html>, so it also works outside the layout context). */
export function isBubbleLayout(): boolean {
  return typeof document !== 'undefined' && document.documentElement.getAttribute('data-layout') === 'bubble';
}

export function isDarkMode(): boolean {
  return typeof document !== 'undefined' && document.documentElement.getAttribute('data-mode') === 'dark';
}
