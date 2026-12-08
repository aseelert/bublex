import { appStorage } from '../storage';
/**
 * Layout Manager
 *
 * Runtime workspace-arrangement switching. A layout only changes how the
 * existing panels are arranged — never the data, state, or the panels'
 * internals. Persisted to localStorage under 'app-layout' and reflected on
 * <html data-layout="…"> so CSS can hook density/width tweaks.
 *
 * Appearance (light / dark / system) is stored PER LAYOUT, so Bento can stay
 * light while Insights runs dark (or the other way round). The resolved result
 * is reflected on <html> as:
 *   data-mode="dark"      → full dark palette (styles/dark-mode.css); absent = light
 *   data-chrome="dark"    → dark side rail + top bar: in light mode when that layout's
 *                           navigation is set to Dark (Insights only).
 *                           Absent = the rail and bar follow the palette.
 */
export type LayoutName = 'insights' | 'bubble';
export type ThemeMode = 'light' | 'dark' | 'system';
export type NavChrome = 'dark' | 'light';

export const LAYOUTS: Array<{
  id: LayoutName;
  label: string;
  description: string;
}> = [
  { id: 'bubble', label: 'Bubble (default)', description: 'Soft rounded panels, a side dock and the note with its context as coloured tiles.' },
  { id: 'insights', label: 'Insights', description: 'The classic workspace with a top bar and a collapsible Insights rail.' },
];

export const MODES: Array<{ id: ThemeMode; label: string }> = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'System' },
];

const LAYOUT_KEY = 'app-layout';
const modeKey = (layout: LayoutName) => `app-mode-${layout}`;
const chromeKey = (layout: LayoutName) => `app-chrome-${layout}`;

function read(key: string): string | null {
  try {
    return appStorage.getItem(key);
  } catch (e) {
    console.error(`Failed to read ${key} from storage:`, e);
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    appStorage.setItem(key, value);
  } catch (e) {
    console.error(`Failed to save ${key} to storage:`, e);
  }
}

export function getLayout(): LayoutName {
  const v = read(LAYOUT_KEY);
  // Bubble replaced Bento: a saved Bento choice (and its light/dark setting) moves over.
  if (v === 'bento') return migrateBento();
  return v && LAYOUTS.some((l) => l.id === v) ? (v as LayoutName) : 'bubble';
}

/** One-time move of the retired Bento layout to Bubble, keeping its appearance. */
export function migrateBento(): LayoutName {
  const oldMode = read('app-mode-bento');
  if (oldMode && !read(modeKey('bubble'))) write(modeKey('bubble'), oldMode);
  write(LAYOUT_KEY, 'bubble');
  return 'bubble';
}

/** Saved appearance for one layout. Nothing saved yet: follow the OS (prefers-color-scheme); the first toggle is remembered. */
export function getMode(layout: LayoutName): ThemeMode {
  const v = read(modeKey(layout)) as ThemeMode | null;
  return v && MODES.some((m) => m.id === v) ? v : 'system';
}

export function saveMode(layout: LayoutName, mode: ThemeMode): void {
  write(modeKey(layout), mode);
}

/** Side rail + top bar in light mode (Insights only; Bubble has its own dock). */
export function getChrome(layout: LayoutName): NavChrome {
  const v = read(chromeKey(layout));
  if (v === 'dark' || v === 'light') return v;
  return 'light';
}

export function saveChrome(layout: LayoutName, chrome: NavChrome): void {
  write(chromeKey(layout), chrome);
}

/** Collapse `system` to the concrete mode the OS currently asks for. */
export function resolveMode(mode: ThemeMode): 'light' | 'dark' {
  if (mode !== 'system') return mode;
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

/** Reflect layout + appearance on <html> (CSS hooks). Idempotent. */
export function applyAppearance(layout: LayoutName, mode: ThemeMode, chrome: NavChrome): void {
  const root = document.documentElement;
  const resolved = resolveMode(mode);

  if (layout === 'insights') root.removeAttribute('data-layout');
  else root.setAttribute('data-layout', layout);

  if (resolved === 'dark') root.setAttribute('data-mode', 'dark');
  else root.removeAttribute('data-mode');

  // Dark chrome: chosen per layout in light mode. Bubble draws its own dock and never uses it.
  const darkChrome = layout !== 'bubble' && resolved === 'light' && chrome === 'dark';
  if (darkChrome) root.setAttribute('data-chrome', 'dark');
  else root.removeAttribute('data-chrome');

  // Native scrollbars, form controls and the canvas overscroll follow the mode.
  root.style.colorScheme = resolved;
}

/** Apply a layout (with its own saved appearance) + persist the layout choice. */
export function setLayout(name: LayoutName): void {
  write(LAYOUT_KEY, name);
  applyAppearance(name, getMode(name), getChrome(name));
}

/** Restore the saved layout + appearance on app load. */
export function initializeLayout(): void {
  setLayout(getLayout());
}
