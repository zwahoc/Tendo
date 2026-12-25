// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { plannerItemFromCloud, plannerSyncPayload } from '../src/shared/planner-sync';
import type { PlannerItem } from '../src/shared/contracts';

const accountId = '00000000-0000-4000-8000-000000000001';
const item: PlannerItem = {
  id: 'linked-plan', accountId, type: 'final_exam', title: 'SPM final exam', courseCode: 'BMSE3153',
  dueDate: '2026-09-24', dueTime: '14:00', priority: 'high', status: 'planned', notes: 'Revise chapter 4',
  link: null, submissionUrl: null, attachmentPaths: [], notificationText: 'Bring calculator.',
  officialExamLink: {
    examId: 'official-exam', linkedAt: '2026-09-23T00:00:00.000Z',
    lastKnownDetails: {
      sessionDescription: 'September Examination', candidateIndex: 'W31169MRSW', courseCode: 'BMSE3153',
      courseName: 'Software Project Management', examDate: '2026-09-24', startTime: '14:00', durationMinutes: 120,
      summary: '', examCode: 'M', paperCode: 'P1', venue: 'H3', seatingRange: '1-65', observedAt: '2026-09-23T00:00:00.000Z',
    },
  },
  createdAt: '2026-09-23T00:00:00.000Z', updatedAt: '2026-09-23T00:00:00.000Z',
};

describe('Planner Cloud payloads', () => {
  it('clears an existing exam link and reminders only when Cloud explicitly clears them', () => {
    const existing = { ...item, reminders: [] };
    const payload = plannerSyncPayload(existing);
    expect(plannerItemFromCloud(accountId, { ...payload, reminders: null, officialExamLink: null }, existing))
      .toMatchObject({ reminders: undefined, officialExamLink: undefined });
    delete payload.reminders;
    delete payload.officialExamLink;
    expect(plannerItemFromCloud(accountId, payload, existing))
      .toMatchObject({ reminders: [], officialExamLink: item.officialExamLink });
  });

  it('round-trips notification text and the official exam link', () => {
    expect(plannerItemFromCloud(accountId, plannerSyncPayload(item), null)).toMatchObject({
      notificationText: 'Bring calculator.',
      officialExamLink: { examId: 'official-exam', lastKnownDetails: { venue: 'H3' } },
    });
  });

  it('preserves new linked fields when an older payload omits them', () => {
    const payload = plannerSyncPayload(item);
    delete payload.notificationText;
    delete payload.officialExamLink;
    expect(plannerItemFromCloud(accountId, payload, item)).toMatchObject({
      notificationText: 'Bring calculator.',
      officialExamLink: { examId: 'official-exam' },
    });
  });
});
