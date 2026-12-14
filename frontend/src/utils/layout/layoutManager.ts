import { appStorage } from '../storage';
/**
 * Appearance
 *
 * Bubble is the only workspace layout. <html data-layout="bubble"> stays set because every
 * Bubble style is scoped to it (styles/bubble/*.css, --bx-* variables).
 *
 * The appearance (light / dark / system) is stored under 'app-mode-bubble' and reflected on <html>:
 *   data-mode="dark"  → full dark palette (styles/dark-mode.css); absent = light
 *
 * Older versions also offered an Insights layout ('app-layout' = 'insights') with its own
 * appearance and navigation colour; utils/storage.ts moves such a setting to Bubble once.
 */
export type ThemeMode = 'light' | 'dark' | 'system';

export const MODES: Array<{ id: ThemeMode; label: string }> = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'System' },
];

const MODE_KEY = 'app-mode-bubble';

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

/** Saved appearance. Nothing saved yet: follow the OS (prefers-color-scheme); the first toggle is remembered. */
export function getMode(): ThemeMode {
  const v = read(MODE_KEY) as ThemeMode | null;
  return v && MODES.some((m) => m.id === v) ? v : 'system';
}

export function saveMode(mode: ThemeMode): void {
  write(MODE_KEY, mode);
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

/** Reflect the layout + appearance on <html> (CSS hooks). Idempotent. */
export function applyAppearance(mode: ThemeMode): void {
  const root = document.documentElement;
  const resolved = resolveMode(mode);

  root.setAttribute('data-layout', 'bubble');

  if (resolved === 'dark') root.setAttribute('data-mode', 'dark');
  else root.removeAttribute('data-mode');

  // Native scrollbars, form controls and the canvas overscroll follow the mode.
  root.style.colorScheme = resolved;
}

/** Restore the saved appearance on app load (before the first paint, so there is no flash of the wrong theme). */
export function initializeLayout(): void {
  applyAppearance(getMode());
}
