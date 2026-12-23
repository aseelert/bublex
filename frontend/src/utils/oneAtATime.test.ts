import { describe, expect, it, vi } from 'vitest';
import { oneAtATime } from './oneAtATime';

describe('oneAtATime', () => {
  it('runs a double click once, and the next click after it again', async () => {
    const once = oneAtATime();
    const create = vi.fn(async () => true);
    expect(await Promise.all([once(create), once(create)])).toEqual([true, false]);
    expect(await once(create)).toBe(true);
    expect(create).toHaveBeenCalledTimes(2);
  });
  it('is free again after an error', async () => {
    const once = oneAtATime();
    await expect(once(async () => { throw new Error('refused'); })).rejects.toThrow('refused');
    expect(await once(async () => true)).toBe(true);
  });
});
