// @vitest-environment node
import { expect, it } from 'vitest';
import { describeCounts } from './taskCounts';

const none = { new: 0, changed: 0, ticked_off_there: 0, opened_there: 0, done_here: 0, opened_here: 0 };

it('names only what happened', () => {
  expect(describeCounts({ ...none, new: 2, done_here: 1 })).toBe('2 new, 1 completed in Bublex.');
  expect(describeCounts(none)).toBe('Everything is up to date.');
});
