import { describe, expect, it } from 'vitest';
import { findInstalledModel, recommendedGroup, sameModel } from './models';

describe('sameModel', () => {
  it('treats name and name:latest as one model', () => {
    expect(sameModel('gemma4:latest', 'gemma4')).toBe(true);
    expect(sameModel('gemma4:26b', 'gemma4')).toBe(false);
  });
});

describe('findInstalledModel', () => {
  const available = ['gemma4:latest', 'mxbai-embed-large:latest'];

  it('finds the exact tag and the tag without :latest', () => {
    expect(findInstalledModel('mxbai-embed-large', [], available)).toBe('mxbai-embed-large:latest');
    expect(findInstalledModel('gemma4:26b', [], ['gemma4:26b'])).toBe('gemma4:26b');
  });

  it('does not count another size of the same family', () => {
    expect(findInstalledModel('gemma4:26b', [], available)).toBeNull();
    expect(findInstalledModel('gemma4:31b', [], available)).toBeNull();
  });

  it('counts an alias of the same download', () => {
    expect(findInstalledModel('gemma4:e4b', ['gemma4', 'gemma4:latest'], available)).toBe('gemma4:latest');
  });

  it('returns null when nothing is installed', () => {
    expect(findInstalledModel('qwen3.8:27b', [], [])).toBeNull();
  });
});

describe('recommendedGroup', () => {
  it('groups chat models by memory and embedding models last', () => {
    expect(recommendedGroup({ kind: 'chat', rank: 1, min_ram_gb: 32 })).toBe('Chat models for Macs with 32 GB or more');
    expect(recommendedGroup({ kind: 'chat', rank: 10, min_ram_gb: 8 })).toBe('Chat models for Macs with 8 GB or more');
    expect(recommendedGroup({ kind: 'chat', rank: 1, min_ram_gb: null })).toBe('Chat models');
    expect(recommendedGroup({ kind: 'embedding', rank: null })).toBe('Embedding models (search by meaning)');
    expect(recommendedGroup({ rank: null })).toBe('Embedding models (search by meaning)');
  });
});
