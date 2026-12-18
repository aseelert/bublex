import { describe, expect, it } from 'vitest';
import { featuresLink, parseFeaturesTarget } from './featuresLink';

describe('featuresLink', () => {
  it('builds the link to the Features card', () => {
    expect(featuresLink()).toBe('/settings?section=admin&anchor=features');
  });
  it('adds the feature and encodes it', () => {
    expect(featuresLink('goals')).toBe('/settings?section=admin&anchor=features&feature=goals');
    expect(featuresLink(' a b&c ')).toBe('/settings?section=admin&anchor=features&feature=a+b%26c');
  });
  it('round-trips through the parser', () => {
    expect(parseFeaturesTarget(featuresLink('today_digest').replace('/settings', ''))).toEqual({ scroll: true, feature: 'today_digest' });
    expect(parseFeaturesTarget('?section=admin&anchor=features')).toEqual({ scroll: true, feature: '' });
  });
  it('ignores plain Admin links and other sections', () => {
    expect(parseFeaturesTarget('?section=admin')).toBeNull();
    expect(parseFeaturesTarget('?section=ai&anchor=features')).toBeNull();
    expect(parseFeaturesTarget('')).toBeNull();
  });
  it('keeps an unknown feature value as it is (the list then shows nothing)', () => {
    expect(parseFeaturesTarget('?section=admin&feature=nope')).toEqual({ scroll: true, feature: 'nope' });
  });
});
