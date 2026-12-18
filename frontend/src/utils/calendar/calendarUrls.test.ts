import { describe, expect, it } from 'vitest';
import { activityIcsUrl, feedQuery, feedUrl, isLocalUrl, noteIcsUrl, toWebcal } from './calendarUrls';

describe('calendar urls', () => {
  it('builds the download links', () => {
    expect(activityIcsUrl(12)).toBe('/api/calendar/activities/12.ics');
    expect(noteIcsUrl(3)).toBe('/api/calendar/notes/3.ics');
  });

  it('leaves out empty filters', () => {
    expect(feedQuery()).toBe('');
    expect(feedQuery({ accountId: null, overdueOnly: false, timezone: '  ' })).toBe('');
  });

  it('adds the chosen filters', () => {
    expect(feedQuery({ accountId: 4, personId: 7, overdueOnly: true, timezone: 'Europe/Berlin' })).toBe('?account_id=4&person_id=7&overdue=true&tz=Europe%2FBerlin');
    expect(feedUrl('http://localhost:8000/api/calendar/feed.ics', { customerId: 2 })).toBe('http://localhost:8000/api/calendar/feed.ics?customer_id=2');
  });

  it('adds several people as a readable comma separated list', () => {
    expect(feedQuery({ personIds: [4, 7, 9] })).toBe('?person_ids=4,7,9');
    expect(feedQuery({ personIds: [] })).toBe('');
    expect(feedQuery({ accountId: 2, personIds: [4, 7], timezone: 'Europe/Berlin' })).toBe('?account_id=2&person_ids=4,7&tz=Europe%2FBerlin');
    expect(feedUrl('http://localhost:8000/api/calendar/feed.ics', { personId: 1, personIds: [2, 3] })).toBe(
      'http://localhost:8000/api/calendar/feed.ics?person_id=1&person_ids=2,3',
    );
  });

  it('adds the feed token when a login protects Bublex', () => {
    expect(feedQuery({ token: 'abc-DEF_123' })).toBe('?token=abc-DEF_123');
    expect(feedQuery({ accountId: 4, overdueOnly: true, token: 'tok' })).toBe('?account_id=4&overdue=true&token=tok');
    expect(feedUrl('http://localhost:8000/api/calendar/feed.ics', { token: 'tok' })).toBe('http://localhost:8000/api/calendar/feed.ics?token=tok');
    expect(toWebcal(feedUrl('https://nas.example.net/api/calendar/feed.ics', { personIds: [2, 3], token: 'tok' }))).toBe(
      'webcal://nas.example.net/api/calendar/feed.ics?person_ids=2,3&token=tok',
    );
  });

  it('leaves the token out when there is none', () => {
    expect(feedQuery({ token: null })).toBe('');
    expect(feedQuery({ token: '  ' })).toBe('');
    expect(feedUrl('http://localhost:8000/api/calendar/feed.ics', { token: undefined })).toBe('http://localhost:8000/api/calendar/feed.ics');
  });

  it('makes a webcal link', () => {
    expect(toWebcal('http://localhost:8000/api/calendar/feed.ics?overdue=true')).toBe('webcal://localhost:8000/api/calendar/feed.ics?overdue=true');
    expect(toWebcal('https://example.com/feed.ics')).toBe('webcal://example.com/feed.ics');
  });
});

describe('isLocalUrl', () => {
  it('detects links that only this computer can reach', () => {
    expect(isLocalUrl('http://localhost:8000/api/calendar/feed.ics')).toBe(true);
    expect(isLocalUrl('webcal://127.0.0.1:8000/api/calendar/feed.ics')).toBe(true);
    expect(isLocalUrl('http://[::1]:8000/x')).toBe(true);
    expect(isLocalUrl('https://bublex.example.net/api/calendar/feed.ics')).toBe(false);
    expect(isLocalUrl('not a url')).toBe(false);
  });
});
