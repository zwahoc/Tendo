// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { normalizeReceiptTimestamp } from '../src/main/attendance-receipt-time';

describe('attendance receipt timestamps', () => {
  it('attaches TARUMT time-only values to the Malaysia date of the receipt', () => {
    expect(normalizeReceiptTimestamp('02:23 PM', '2026-08-10T06:23:21.676Z'))
      .toBe('2026-08-10T14:23:00+08:00');
    expect(normalizeReceiptTimestamp('12:05 AM', '2026-08-10T16:10:00.000Z'))
      .toBe('2026-08-11T00:05:00+08:00');
  });

  it('preserves complete upstream timestamps', () => {
    expect(normalizeReceiptTimestamp('2026-08-10T14:23:00+08:00', '2026-08-10T06:23:21.676Z'))
      .toBe('2026-08-10T14:23:00+08:00');
  });
});
