import { beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetMemoryForTests, getString, resetStaleView, setString } from '../storage';
import { getClosedTiles, getHiddenTiles, NOTE_TILES, saveClosedTiles, setTileHidden } from './noteTiles';

describe('noteTiles', () => {
  beforeEach(() => _resetMemoryForTests());

  it('shows every tile on a fresh profile and on an old one without the key', () => {
    expect(getHiddenTiles()).toEqual([]);
    setString('bentoClosedTiles', '["ai","tags"]'); // an older version only knew folding
    expect(getHiddenTiles()).toEqual([]);
    expect([...getClosedTiles()]).toEqual(['ai', 'tags']);
  });

  it('hides and shows a tile, and tells the open views', () => {
    const heard = vi.fn();
    window.addEventListener('bublex-note-tiles-hidden', heard);
    expect(setTileHidden('ai', true)).toEqual(['ai']);
    expect(setTileHidden('ai', true)).toEqual(['ai']);
    expect(setTileHidden('tags', true)).toEqual(['ai', 'tags']);
    expect(getString('bentoHiddenTiles')).toBe('["ai","tags"]');
    expect(setTileHidden('ai', false)).toEqual(['tags']);
    expect(heard).toHaveBeenCalledTimes(4);
    window.removeEventListener('bublex-note-tiles-hidden', heard);
  });

  it('drops broken and unknown saved values', () => {
    setString('bentoHiddenTiles', '{broken');
    expect(getHiddenTiles()).toEqual([]);
    setString('bentoHiddenTiles', '["ai","nope",3,"ai","customers"]');
    expect(getHiddenTiles()).toEqual(['ai']);
    setString('bentoClosedTiles', '["nope","customers"]');
    expect([...getClosedTiles()]).toEqual(['customers']);
  });

  it('keeps the folded tiles', () => {
    saveClosedTiles(new Set(['related']));
    expect([...getClosedTiles()]).toEqual(['related']);
  });

  it('lists the AI summary first and every tile once', () => {
    expect(NOTE_TILES[0].key).toBe('ai');
    expect(new Set(NOTE_TILES.map(t => t.key)).size).toBe(NOTE_TILES.length);
  });

  it('Reset view shows every tile again', () => {
    setTileHidden('ai', true);
    resetStaleView();
    expect(getHiddenTiles()).toEqual([]);
  });
});
