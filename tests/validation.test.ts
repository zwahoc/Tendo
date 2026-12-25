// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { attendanceCodeSchema, loginInputSchema } from '../src/shared/validation';

describe('renderer-to-main input validation', () => {
  it.each(['000000', '123456', '999999'])('accepts six-digit code %s', (code) => {
    expect(attendanceCodeSchema.parse(code)).toBe(code);
  });

  it.each(['', '12345', '1234567', '12A456', ' 123456 '])('rejects invalid code %j', (code) => {
    expect(attendanceCodeSchema.safeParse(code).success).toBe(false);
  });

  it('normalizes account text without dropping the password', () => {
    const parsed = loginInputSchema.parse({
      label: '  Main account  ',
      studentId: '  0000001  ',
      password: ' secret with spaces ',
    });
    expect(parsed.label).toBe('Main account');
    expect(parsed.studentId).toBe('0000001');
    expect(parsed.password).toBe(' secret with spaces ');
  });
});
