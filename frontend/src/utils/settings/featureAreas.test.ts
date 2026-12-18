import { describe, expect, it } from 'vitest';
import type { FeatureFlag } from '../../services/api/admin.api';
import { FEATURE_AREA_IDS, areaCounts, areaOf, areaOfKey, featuresInTabOrder, featuresOfArea, filterFeatures, isChanged } from './featureAreas';

const f = (key: string, area: string | undefined, enabled = true, dflt = true, label = key): FeatureFlag => ({
  key, label, description: `About ${label}.`, default: dflt, enabled, overridden: enabled !== dflt, requires_db: false, issue: null, area,
});
const LIST: FeatureFlag[] = [
  f('vector_store', 'ai'),
  f('ai', 'ai', false, true, 'AI'),
  f('goals', 'goals', true, false, 'Goals'),
  f('goal_review', 'goals', false, false, 'Goal review'),
  f('webhooks', 'connections', false, false, 'Outgoing webhooks'),
  f('backup_restore', 'system'),
];

describe('Admin → Features tabs', () => {
  it('has the seven areas in order, Other last', () => {
    expect(FEATURE_AREA_IDS).toEqual(['ai', 'notes', 'goals', 'capture', 'sources', 'connections', 'system', 'other']);
  });
  it('puts a feature with an unknown or missing area into Other', () => {
    expect(areaOf({ area: 'goals' })).toBe('goals');
    expect(areaOf({ area: 'nope' })).toBe('other');
    expect(areaOf({})).toBe('other');
  });
  it('pins the AI main switch on top of its tab', () => {
    expect(featuresOfArea(LIST, 'ai').map((x) => x.key)).toEqual(['ai', 'vector_store']);
    expect(featuresOfArea(LIST, 'goals').map((x) => x.key)).toEqual(['goals', 'goal_review']);
  });
  it('counts "on of total" per tab and shows Other only when it holds something', () => {
    const counts = areaCounts(LIST);
    expect(counts.find((c) => c.id === 'ai')).toMatchObject({ on: 1, total: 2, changed: 1 });
    expect(counts.find((c) => c.id === 'goals')).toMatchObject({ on: 1, total: 2, changed: 1 });
    expect(counts.find((c) => c.id === 'notes')).toMatchObject({ on: 0, total: 0 });
    expect(counts.some((c) => c.id === 'other')).toBe(false);
    expect(areaCounts([...LIST, f('new_thing', undefined)]).slice(-1)[0]).toMatchObject({ id: 'other', total: 1 });
  });
  it('searches all tabs, by key, label, text or tab name', () => {
    expect(filterFeatures(LIST, 'goal', 'all').map((x) => x.key)).toEqual(['goals', 'goal_review']);
    expect(filterFeatures(LIST, 'WEBHOOKS', 'all').map((x) => x.key)).toEqual(['webhooks']);
    expect(filterFeatures(LIST, 'data & system', 'all').map((x) => x.key)).toEqual(['backup_restore']);
    expect(featuresInTabOrder(filterFeatures(LIST, 'o', 'all')).map((x) => x.key).slice(0, 2)).toEqual(['ai', 'vector_store']);
  });
  it('filters On, Off and Changed from default', () => {
    expect(filterFeatures(LIST, '', 'on').map((x) => x.key)).toEqual(['vector_store', 'goals', 'backup_restore']);
    expect(filterFeatures(LIST, '', 'off').map((x) => x.key)).toEqual(['ai', 'goal_review', 'webhooks']);
    expect(filterFeatures(LIST, '', 'changed').map((x) => x.key)).toEqual(['ai', 'goals']);
    expect(isChanged({ enabled: true, default: true, overridden: false })).toBe(false);
  });
  it('finds the tab of a linked feature key, nothing for a search word', () => {
    expect(areaOfKey(LIST, 'goal_review')).toBe('goals');
    expect(areaOfKey(LIST, ' ai ')).toBe('ai');
    expect(areaOfKey(LIST, 'search text')).toBe('');
  });
});
