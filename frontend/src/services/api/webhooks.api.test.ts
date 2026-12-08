// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { describeDelivery } from './webhooks.api';

describe('describeDelivery', () => {
  it('says not sent yet', () => expect(describeDelivery(null)).toBe('Not sent yet'));
  it('shows success', () =>
    expect(describeDelivery({ event: 'x', at: '', ok: true, status: 204, error: null, attempts: 1 })).toBe('Delivered (HTTP 204)'));
  it('shows failure with tries', () =>
    expect(describeDelivery({ event: 'x', at: '', ok: false, status: 500, error: 'HTTP 500', attempts: 3 })).toBe('Failed after 3 tries: HTTP 500'));
});
