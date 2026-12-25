// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decodedParameterString, signRequest } from '../src/main/integrations/tarumt/sign-request';

describe('TARUMT request signing contract', () => {
  const now = '100';
  const key = 'test-only';

  it('is deterministic for identical inputs', () => {
    expect(signRequest('a=1', now, key)).toBe(signRequest({ a: '1' }, now, key));
  });

  it('handles escaped characters', () => {
    expect(decodedParameterString('a=one+two&b=%2B')).toBe('a=one two&b=+');
  });

  it('distinguishes parameter order', () => {
    expect(signRequest({ a: 1, b: 2 }, now, key)).not.toBe(signRequest({ b: 2, a: 1 }, now, key));
  });

  it('rejects missing configuration', () => {
    expect(() => signRequest('a=1', now, '')).toThrow(/not configured/i);
  });
});
