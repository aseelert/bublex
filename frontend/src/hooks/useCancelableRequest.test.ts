import { describe, expect, it } from 'vitest';
import { isRequestCanceled } from './useCancelableRequest';

describe('isRequestCanceled', () => {
  it('recognises aborted axios and fetch requests', () => {
    expect(isRequestCanceled({ code: 'ERR_CANCELED' })).toBe(true);
    expect(isRequestCanceled({ name: 'CanceledError' })).toBe(true);
    expect(isRequestCanceled({ name: 'AbortError' })).toBe(true);
  });
  it('does not hide real failures', () => {
    expect(isRequestCanceled({ code: 'ERR_NETWORK' })).toBe(false);
    expect(isRequestCanceled(new Error('boom'))).toBe(false);
    expect(isRequestCanceled(null)).toBe(false);
  });
});
