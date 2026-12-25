// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { paMalaysiaNow } from '../src/main/services/pa-time';

describe('PA Malaysia-relative time', () => {
  it('uses the Malaysia date when UTC is still on the previous day', () => {
    expect(paMalaysiaNow(new Date('2026-09-26T17:15:00.000Z'))).toEqual({
      instantUtc: '2026-09-26T17:15:00.000Z', localDateTime: '2026-09-27 01:15',
      localDate: '2026-09-27',
    });
  });
});
