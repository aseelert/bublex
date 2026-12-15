import { describe, expect, it } from 'vitest';
import * as LucideIcons from 'lucide-react';
import { resolveIcon, toIconName } from './iconName';

describe('toIconName', () => {
  it('turns the forms AI and MCP write into lucide names', () => {
    expect(toIconName('zap')).toBe('Zap');
    expect(toIconName('shopping-cart')).toBe('ShoppingCart');
    expect(toIconName('shopping_cart')).toBe('ShoppingCart');
    expect(toIconName('radio tower')).toBe('RadioTower');
    expect(toIconName('building-2')).toBe('Building2');
    expect(toIconName('ShoppingCartIcon')).toBe('ShoppingCart');
    expect(toIconName('Building2')).toBe('Building2');
    expect(toIconName('')).toBe('');
  });
  it('finds the real icon for each of them', () => {
    for (const n of ['zap', 'shopping-cart', 'shield-check', 'radio-tower', 'stethoscope', 'building-2', 'Factory']) {
      expect(resolveIcon(LucideIcons as unknown as Record<string, unknown>, n)).toBeTruthy();
    }
    expect(resolveIcon(LucideIcons as unknown as Record<string, unknown>, 'no-such-icon')).toBeUndefined();
  });
});
