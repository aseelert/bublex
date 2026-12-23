import { describe, expect, it } from 'vitest';
import { anchorPanel } from './anchorPanel';

const dockButton = (top: number) => {
  document.body.innerHTML = '<div data-bubble-dock><button></button></div>';
  const btn = document.querySelector('button')!;
  btn.getBoundingClientRect = () => ({ top, bottom: top + 44, right: 60 }) as DOMRect;
  return btn;
};
const px = (max?: string) => Number(/(-?\d+)px\)$/.exec(max ?? '')?.[1]);

describe('a panel opened from the dock', () => {
  it.each([[800, 560], [660, 420], [520, 40]])('stays inside a window %i px high', (height, top) => {
    Object.assign(window, { innerWidth: 1280, innerHeight: height });
    const pos = anchorPanel(dockButton(top));
    expect((pos.top ?? pos.bottom)! + px(pos.maxHeight)).toBeLessThanOrEqual(height - 12);
  });
});
