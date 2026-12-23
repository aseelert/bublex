import { describe, expect, it } from 'vitest';
import { countOf, importableFiles, pathOf } from './markdownFiles';

const file = (path: string): File => {
  const f = new File(['x'], path.split('/').pop()!);
  Object.defineProperty(f, 'webkitRelativePath', { value: path.includes('/') ? path : '' });
  return f;
};

describe('markdown import files', () => {
  it('keeps notes, pictures and zips and leaves hidden folders out', () => {
    const picked = ['Vault/a.md', 'Vault/pics/b.PNG', 'Vault/.obsidian/c.md', 'Vault/d.pdf', 'e.zip', 'Vault/.DS_Store'].map(file);
    expect(importableFiles(picked).map(pathOf)).toEqual(['Vault/a.md', 'Vault/pics/b.PNG', 'e.zip']);
  });
  it('counts in words', () => {
    expect([countOf(1, 'note'), countOf(2, 'note'), countOf(0, 'copy', 'copies')]).toEqual(['1 note', '2 notes', '0 copies']);
  });
});
