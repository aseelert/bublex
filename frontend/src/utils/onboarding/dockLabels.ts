/** Labelled (expanded) dock: the user's choice wins; without a choice labels show on wide windows. */
import { appStorage } from '../storage';
import { PHONE_MAX } from '../layout/phonePane';
export const DOCK_LABELS_KEY = 'bublex.dock.labels';
export const DOCK_AUTO_WIDTH = 1600;

export type DockLabelsPref = 'on' | 'off' | null;

export function readDockPref(storage: Pick<Storage, 'getItem'> = appStorage): DockLabelsPref {
  try {
    const v = storage.getItem(DOCK_LABELS_KEY);
    return v === 'on' || v === 'off' ? v : null;
  } catch {
    return null;
  }
}

export function resolveDockLabels(pref: DockLabelsPref, width: number): boolean {
  if (width <= PHONE_MAX) return false; // the bar at the bottom of a phone has no room for them
  if (pref) return pref === 'on';
  return width >= DOCK_AUTO_WIDTH;
}
