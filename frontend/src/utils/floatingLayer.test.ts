import { describe, expect, it } from 'vitest';
import { floatingLayerOpen, inFloatingLayer, isOutside } from './floatingLayer';

describe('floating layer', () => {
  it('treats clicks in a portal menu as inside', () => {
    const panel = document.createElement('div');
    const portal = document.createElement('div');
    portal.setAttribute('data-floating-layer', '');
    const option = document.createElement('button');
    portal.appendChild(option);
    const elsewhere = document.createElement('p');
    document.body.append(panel, portal, elsewhere);
    expect(inFloatingLayer(option)).toBe(true);
    expect(isOutside(panel, option)).toBe(false);
    expect(isOutside(panel, elsewhere)).toBe(true);
    expect(floatingLayerOpen()).toBe(true);
    portal.remove();
    expect(floatingLayerOpen()).toBe(false);
  });
});
