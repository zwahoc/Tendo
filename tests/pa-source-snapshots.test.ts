import { describe, expect, it } from 'vitest';
import { capturePaSourceSnapshots } from '../src/main/services/pa-source-snapshots';
import type { PaContextPacket } from '../src/main/services/pa-context';

const context: PaContextPacket = {
  observedAt: '2026-10-01T09:00:00.000Z', timeZone: 'Asia/Kuala_Lumpur', page: 'planner',
  profile: { label: 'Demo' }, planner: [{ id: 'item-1', title: 'Report', courseCode: 'TEST1001',
    dueDate: '2026-10-09', dueTime: '17:00', status: 'planned', priority: 'high' }],
  marks: [{ id: 'marks-1', courseCode: 'TEST1001', courseName: 'Synthetic course', creditHours: 3,
    targetPercent: 80, projectedFinalPercent: 75, finalExamWeight: 50, components: [] }],
  exams: [], courses: [], classes: [], attendance: [], calendars: [],
  calendarEvents: [{ id: 'event-1', calendarId: 'personal', summary: 'Study', description: null,
    startsAt: '2026-10-02T10:00:00+08:00', endsAt: '2026-10-02T11:00:00+08:00',
    location: 'Library', transparency: 'opaque' }],
  calendarLastSyncedAt: '2026-10-01T08:59:00.000Z', changes: [], catchupLastReadAt: null,
  memories: [], recentChat: [], archivedSemesters: [],
};

describe('Tendo AI citation snapshots', () => {
  it('captures only cited records and their check times', () => {
    const sources = capturePaSourceSnapshots(context, [
      { kind: 'marks', id: 'marks-1', label: 'Synthetic course' },
      { kind: 'calendar', id: 'event-1', label: 'Study' },
    ]);
    expect(sources).toHaveLength(2);
    expect(sources[0].snapshot?.fields).toContainEqual({ label: 'Expected final mark', value: '75' });
    expect(sources[1].snapshot).toMatchObject({ calendarId: 'personal',
      checkedAt: '2026-10-01T08:59:00.000Z', fields: expect.arrayContaining([
        { label: 'Location', value: 'Library' },
      ]) });
    expect(JSON.stringify(sources)).not.toContain('Report');
  });

  it('snapshots a cited Calendar event fetched in a later read round', () => {
    const packet: PaContextPacket = { ...context, calendarEvents: [],
      toolResults: [{ kind: 'calendar_list', id: '', found: true,
        record: { checkedAt: '2026-10-01T08:59:00.000Z', page: 0, total: 1, hasMore: false,
          items: [{ id: 'event-1', calendarId: 'personal', summary: 'Study',
            startsAt: '2026-10-02T10:00:00+08:00', endsAt: '2026-10-02T11:00:00+08:00' }] },
        sources: [{ kind: 'calendar', id: 'event-1', label: 'Study' }] }],
    };
    expect(capturePaSourceSnapshots(packet, [{ kind: 'calendar', id: 'event-1', label: 'Study' }])[0].snapshot)
      .toMatchObject({ calendarId: 'personal', checkedAt: '2026-10-01T08:59:00.000Z',
        fields: expect.arrayContaining([{ label: 'Starts', value: '2026-10-02T10:00:00+08:00' }]) });
  });

  it('keeps the detail read used for a cited Planner item even after another tool runs', () => {
    const packet: PaContextPacket = { ...context, toolResults: [
      { kind: 'planner_detail', id: 'item-1', found: true,
        record: { id: 'item-1', title: 'Report', dueDate: '2026-10-10', notes: 'Check the rubric' },
        sources: [{ kind: 'planner', id: 'item-1', label: 'Report' }] },
      { kind: 'course_list', id: '', found: true, record: { items: [] } },
    ] };
    const fields = capturePaSourceSnapshots(packet, [{ kind: 'planner', id: 'item-1', label: 'Report' }])[0]
      .snapshot?.fields;
    expect(fields).toContainEqual({ label: 'Due date', value: '2026-10-10' });
    expect(fields).toContainEqual({ label: 'Notes', value: 'Check the rubric' });
  });

  it('snapshots the correct Calendar when two selected calendars have the same event ID', () => {
    const packet: PaContextPacket = { ...context, calendarEvents: [
      { ...context.calendarEvents[0], id: 'same-id', calendarId: 'personal', summary: 'Personal study' },
      { ...context.calendarEvents[0], id: 'same-id', calendarId: 'work', summary: 'Work meeting' },
    ] };
    const source = capturePaSourceSnapshots(packet, [{ kind: 'calendar', id: 'same-id',
      calendarId: 'work', label: 'Work meeting' }])[0];
    expect(source.snapshot).toMatchObject({ calendarId: 'work',
      fields: expect.arrayContaining([{ label: 'Event', value: 'Work meeting' }]) });
  });
});
