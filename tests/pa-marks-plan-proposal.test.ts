// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import type { generatePaMarksPlanIntent } from '../src/main/services/pa-marks-plan-intent';
import { buildPaMarksPlanProposal } from '../src/main/services/pa-marks-plan-proposal';
import { PaService } from '../src/main/services/pa-service';
import type { TendoService } from '../src/main/services/tendo-service';
import type { GradeCoursePlan } from '../src/shared/contracts';

describe('Tendo AI Marks plan creation and deletion', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; vi.useRealTimers(); });

  function setup() {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-25T00:00:00.000Z'));
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const course: GradeCoursePlan = { id: 'course-1', accountId, courseCode: 'BMXX1001',
      courseName: 'Example subject', creditHours: 3, targetPercent: 80,
      finalExamWeight: 50, projectedFinalPercent: null, manualGradePoint: null,
      componentWeightMode: 'coursework', components: [{ id: 'component-1', name: 'Assignment',
        weight: 100, score: null, expectedScore: null, maximum: null, confirmed: false }],
      createdAt: '2026-09-20T00:00:00.000Z', updatedAt: '2026-09-20T00:00:00.000Z' };
    database.saveGradeCourse(course);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const interpret = vi.fn().mockResolvedValue({ kind: 'create', clarification: '', targetId: '',
      courseCode: 'BMXX1002', courseName: 'New subject', creditHours: 3,
      targetPercent: 80, finalExamWeight: 50,
      components: [{ name: 'Assignment', weight: 40 }, { name: 'Midterm', weight: 60 }],
    }) as typeof generatePaMarksPlanIntent;
    const saveGradeCourse = vi.fn(async (plan: GradeCoursePlan) => {
      database!.saveGradeCourse(plan);
      return { ok: true as const, data: { courses: database!.listGradeCourses(accountId),
        settings: database!.getGradeSettings(accountId), officialResults: null } };
    });
    const removeGradeCourse = vi.fn(async (_accountId: string, id: string) => {
      database!.removeGradeCourse(accountId, id);
      return { ok: true as const, data: { courses: database!.listGradeCourses(accountId),
        settings: database!.getGradeSettings(accountId), officialResults: null } };
    });
    const service = { saveGradeCourse, removeGradeCourse } as unknown as TendoService;
    const pa = new PaService(database, credentials, undefined, undefined, undefined, undefined,
      undefined, undefined, service, undefined, undefined, undefined, undefined, undefined, interpret);
    return { accountId, course, pa, interpret, saveGradeCourse, removeGradeCourse };
  }

  it('prepares a complete new course plan and saves only after Apply', async () => {
    const { accountId, pa, saveGradeCourse } = setup();
    const prepared = await pa.sendMessage(accountId, null,
      'Create a Marks course plan for BMXX1002, New subject, 3 credits, 80% target, 50% final, Assignment 40% and Midterm 60% of coursework.', 'marks');
    expect(prepared).toMatchObject({ ok: true, data: { marksPlanProposalId: expect.any(String) } });
    if (!prepared.ok || !prepared.data.marksPlanProposalId) return;
    const proposal = database!.getPaMarksPlanProposal(accountId, prepared.data.marksPlanProposalId)!;
    expect(proposal.after?.components).toHaveLength(2);
    expect(saveGradeCourse).not.toHaveBeenCalled();
    expect(database!.listGradeCourses(accountId)).toHaveLength(1);
    expect(await pa.applyMarksPlanProposal(accountId, proposal.id, ''))
      .toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(database!.listGradeCourses(accountId)).toHaveLength(2);
  });

  it('requires typed confirmation before deleting an existing plan', async () => {
    const { accountId, course, pa, interpret, removeGradeCourse } = setup();
    vi.mocked(interpret).mockResolvedValueOnce({ kind: 'delete', clarification: '', targetId: course.id,
      courseCode: '', courseName: '', creditHours: 0, targetPercent: 0, finalExamWeight: 0, components: [] });
    const prepared = await pa.sendMessage(accountId, null, 'Delete BMXX1001 Marks course plan.', 'marks');
    if (!prepared.ok || !prepared.data.marksPlanProposalId) throw new Error('Expected proposal');
    const id = prepared.data.marksPlanProposalId;
    expect(await pa.applyMarksPlanProposal(accountId, id, '')).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(removeGradeCourse).not.toHaveBeenCalled();
    expect(await pa.applyMarksPlanProposal(accountId, id, 'DELETE BMXX1001 MARKS PLAN'))
      .toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(database!.listGradeCourses(accountId)).toHaveLength(0);
  });

  it('refuses a stale deletion and a duplicate new course code', async () => {
    const { accountId, course, pa, interpret, removeGradeCourse } = setup();
    vi.mocked(interpret).mockResolvedValueOnce({ kind: 'delete', clarification: '', targetId: course.id,
      courseCode: '', courseName: '', creditHours: 0, targetPercent: 0, finalExamWeight: 0, components: [] });
    const prepared = await pa.sendMessage(accountId, null, 'Delete BMXX1001 Marks course plan.', 'marks');
    if (!prepared.ok || !prepared.data.marksPlanProposalId) throw new Error('Expected proposal');
    database!.saveGradeCourse({ ...course, targetPercent: 85, updatedAt: '2026-09-25T01:00:00.000Z' });
    expect(await pa.applyMarksPlanProposal(accountId, prepared.data.marksPlanProposalId, 'DELETE BMXX1001 MARKS PLAN'))
      .toMatchObject({ ok: true, data: { state: 'failed' } });
    expect(removeGradeCourse).not.toHaveBeenCalled();
    const existing = database!.listGradeCourses(accountId);
    const semesterId = database!.getCurrentSemester(accountId)!.id;
    expect(() => buildPaMarksPlanProposal(accountId, 'chat-1', semesterId, 'Create duplicate', {
      kind: 'create', clarification: '', targetId: '', courseCode: 'BMXX1001', courseName: 'Duplicate',
      creditHours: 3, targetPercent: 80, finalExamWeight: 50,
      components: [{ name: 'Coursework', weight: 100 }],
    }, existing)).toThrow('already exists');
  });

  it('recognizes an interrupted create without creating a duplicate', async () => {
    const { accountId, pa, saveGradeCourse } = setup();
    const prepared = await pa.sendMessage(accountId, null,
      'Create a Marks course plan for BMXX1002, New subject, 3 credits, 80% target, 50% final, Coursework 100%.', 'marks');
    if (!prepared.ok || !prepared.data.marksPlanProposalId) throw new Error('Expected proposal');
    saveGradeCourse.mockImplementationOnce(async (plan) => {
      database!.saveGradeCourse(plan);
      throw new Error('App closed after commit');
    });
    expect(await pa.applyMarksPlanProposal(accountId, prepared.data.marksPlanProposalId, ''))
      .toMatchObject({ ok: true, data: { state: 'failed' } });
    expect(await pa.applyMarksPlanProposal(accountId, prepared.data.marksPlanProposalId, ''))
      .toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(saveGradeCourse).toHaveBeenCalledTimes(1);
  });

  it('asks for missing structure instead of inventing weights', async () => {
    const { accountId, pa, interpret, saveGradeCourse } = setup();
    vi.mocked(interpret).mockResolvedValueOnce({ kind: 'clarify',
      clarification: 'What percentage is the final exam, and how is coursework divided?',
      targetId: '', courseCode: '', courseName: '', creditHours: 0, targetPercent: 0,
      finalExamWeight: 0, components: [] });
    const result = await pa.sendMessage(accountId, null, 'Create a Marks course plan for my new subject.', 'marks');
    expect(result).toMatchObject({ ok: true, data: { modelId: 'Tendo local' } });
    expect(saveGradeCourse).not.toHaveBeenCalled();
  });
});
