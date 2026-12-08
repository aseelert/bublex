/**
 * Scroll cue of the pipeline board (pure logic, no DOM).
 * The board scrolls sideways; the cue says whether there is more to the left / right.
 */
export interface ScrollCue { left: boolean; right: boolean }

/** One pixel of slack: browsers report fractional scroll positions. */
export function scrollCue(scrollLeft: number, clientWidth: number, scrollWidth: number): ScrollCue {
  return {
    left: scrollLeft > 1,
    right: scrollLeft + clientWidth < scrollWidth - 1,
  };
}

/** Distance of one arrow click: most of the visible width, so the next column comes into view whole. */
export function scrollStep(clientWidth: number): number {
  return Math.max(160, Math.round(clientWidth * 0.8));
}
