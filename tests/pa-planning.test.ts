import { describe, expect, it } from 'vitest';
import { suggestPaStudySlots } from '../src/main/services/pa-planning';

describe('study-time candidates', () => {
  it('avoids selected Calendar events and classes with a travel buffer', () => {
    const slots = suggestPaStudySlots(new Date('2026-09-24T00:00:00.000Z'), new Date('2026-09-25T00:00:00.000Z'), 60, [
      { startsAt: '2026-09-24T09:00:00+08:00', endsAt: '2026-09-24T10:00:00+08:00', source: 'class' },
      { startsAt: '2026-09-24T11:00:00+08:00', endsAt: '2026-09-24T12:00:00+08:00', source: 'calendar' },
    ]);
    expect(slots[0].startsAt).toBe('2026-09-24T04:30:00.000Z');
    expect(slots.every((slot) => slot.endsAt <= '2026-09-25T00:00:00.000Z')).toBe(true);
  });

  it('treats all-day events as busy and rejects an overdue deadline', () => {
    const now = new Date('2026-09-24T00:00:00.000Z');
    expect(suggestPaStudySlots(now, new Date('2026-09-24T00:00:00.000Z'), 60, [])).toEqual([]);
    const slots = suggestPaStudySlots(now, new Date('2026-09-27T00:00:00.000Z'), 60, [{
      startsAt: '2026-09-24', endsAt: '2026-09-25', source: 'calendar',
    }]);
    expect(slots[0].startsAt.startsWith('2026-09-25')).toBe(true);
  });
});
