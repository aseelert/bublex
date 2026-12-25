// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readGoogleClient } from './googleClient';

describe('the client file from Google', () => {
  it('gives ID and secret of a desktop client', () => {
    expect(readGoogleClient('{"installed":{"client_id":"1.apps.example","client_secret":"example"}}')).toEqual({ id: '1.apps.example', secret: 'example' });
  });
  it('explains a wrong client type and a wrong file', () => {
    expect(() => readGoogleClient('{"web":{"client_id":"1"}}')).toThrow('Desktop app');
    for (const text of ['', 'null', '[]', '{"installed":{"client_id":"1"}}']) expect(() => readGoogleClient(text)).toThrow('not the client file');
  });
});
