/**
 * Menus that render in a portal (the model picker, the Bubble dropdown) sit outside the popover or panel that
 * opened them. Outside-click handlers must not treat a click inside such a menu as "outside", or the panel closes
 * and takes the menu with it before the click lands (the choice is then lost). Portals mark themselves with
 * FLOATING_LAYER; handlers check inFloatingLayer() / floatingLayerOpen().
 */
export const FLOATING_LAYER = { 'data-floating-layer': '' } as const;

export function inFloatingLayer(target: EventTarget | null): boolean {
  return typeof Element !== 'undefined' && target instanceof Element && !!target.closest('[data-floating-layer]');
}

/** True while a portal menu is open: Escape then belongs to that menu, not to the panel under it. */
export function floatingLayerOpen(): boolean {
  return typeof document !== 'undefined' && !!document.querySelector('[data-floating-layer]');
}

/** Whether a mousedown at `target` is outside `root` (and outside every open portal menu). */
export function isOutside(root: Element | null | undefined, target: EventTarget | null): boolean {
  if (inFloatingLayer(target)) return false;
  return !root?.contains(target as Node);
}
