import { describe, expect, it } from 'vitest';
import { parseEditConflict, withExpectedUpdatedAt } from './editConflict';

const conflictError = (status: number, detail: unknown) => ({ response: { status, data: { detail } } });

describe('parseEditConflict', () => {
  it('reads a 409 edit_conflict', () => {
    const c = parseEditConflict<{ id: number }>(
      conflictError(409, { code: 'edit_conflict', message: 'changed', current_updated_at: '2026-12-08T10:00:00', current: { id: 7 } }),
    );
    expect(c).toEqual({ message: 'changed', currentUpdatedAt: '2026-12-08T10:00:00', current: { id: 7 } });
  });
  it('ignores other errors', () => {
    expect(parseEditConflict(conflictError(409, 'Duplicate'))).toBeNull();
    expect(parseEditConflict(conflictError(500, { code: 'edit_conflict' }))).toBeNull();
    expect(parseEditConflict(new Error('network'))).toBeNull();
    expect(parseEditConflict(null)).toBeNull();
  });
});

describe('withExpectedUpdatedAt', () => {
  it('adds the loaded timestamp', () => {
    expect(withExpectedUpdatedAt({ title: 'a' }, '2026-12-08T10:00:00')).toEqual({ title: 'a', expected_updated_at: '2026-12-08T10:00:00' });
  });
  it('leaves the body alone without a timestamp or when overwriting', () => {
    expect(withExpectedUpdatedAt({ title: 'a' }, null)).toEqual({ title: 'a' });
    expect(withExpectedUpdatedAt({ title: 'a' }, '2026-12-08T10:00:00', true)).toEqual({ title: 'a' });
  });
});
