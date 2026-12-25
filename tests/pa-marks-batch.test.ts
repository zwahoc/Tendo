// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import { buildPaMarksBatch } from '../src/main/services/pa-marks-batch';
import type { generatePaMarksIntent } from '../src/main/services/pa-marks-intent';
import { PaService } from '../src/main/services/pa-service';
import type { TendoService } from '../src/main/services/tendo-service';
import type { GradeCoursePlan } from '../src/shared/contracts';

describe('Tendo AI reviewed Marks changes', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; vi.useRealTimers(); });

  function setup() {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-24T00:00:00.000Z'));
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const course: GradeCoursePlan = { id: 'course-1', accountId, courseCode: 'BMXX1001', courseName: 'Example subject',
      creditHours: 3, targetPercent: 80, finalExamWeight: 50, projectedFinalPercent: null,
      manualGradePoint: null, componentWeightMode: 'coursework', components: [{
        id: 'component-1', name: 'Assignment', weight: 100, score: null, expectedScore: null,
        maximum: 25, confirmed: false,
      }], createdAt: '2026-09-20T00:00:00.000Z', updatedAt: '2026-09-20T00:00:00.000Z' };
    database.saveGradeCourse(course);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const interpret = vi.fn().mockResolvedValue({ clarification: '', actions: [
      { courseId: course.id, componentId: '', field: 'targetPercent', value: '85' },
      { courseId: course.id, componentId: 'component-1', field: 'componentScore', value: '20' },
    ] }) as typeof generatePaMarksIntent;
    const saveGradeCourse = vi.fn(async (next: GradeCoursePlan) => {
      database!.saveGradeCourse(next);
      return { ok: true as const, data: { courses: database!.listGradeCourses(accountId),
        settings: database!.getGradeSettings(accountId), officialResults: null } };
    });
    const gradeService = { saveGradeCourse } as unknown as TendoService;
    const pa = new PaService(database, credentials, undefined, undefined, undefined, undefined,
      undefined, undefined, gradeService, undefined, undefined, interpret);
    return { accountId, course, pa, interpret, saveGradeCourse };
  }

  it('reviews existing course and component marks before saving', async () => {
    const { accountId, course, pa, saveGradeCourse } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Set my marks target to 85 and assignment score to 20.', 'marks');
    expect(prepared).toMatchObject({ ok: true, data: { marksBatchId: expect.any(String) } });
    if (!prepared.ok || !prepared.data.marksBatchId) return;
    expect(saveGradeCourse).not.toHaveBeenCalled();
    expect(database!.listGradeCourses(accountId)[0].targetPercent).toBe(80);
    const batch = database!.getPaMarksBatch(accountId, prepared.data.marksBatchId)!;
    expect(batch.items).toHaveLength(1);
    expect(batch.items[0].after).toMatchObject({ targetPercent: 85, components: [expect.objectContaining({ score: 20 })] });
    vi.setSystemTime(new Date('2026-09-25T01:00:00.000Z'));
    expect(await pa.applyMarksBatch(accountId, batch.id)).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(database!.listGradeCourses(accountId)[0]).toMatchObject({ id: course.id,
      targetPercent: 85, updatedAt: '2026-09-25T01:00:00.000Z' });
    expect(saveGradeCourse).toHaveBeenCalledTimes(1);
  });

  it('rejects a stale plan and permits excluding the failed change', async () => {
    const { accountId, course, pa, saveGradeCourse } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Set my marks target to 85.', 'marks');
    if (!prepared.ok || !prepared.data.marksBatchId) throw new Error('Expected proposal');
    database!.saveGradeCourse({ ...course, targetPercent: 82, updatedAt: '2026-09-24T01:00:00.000Z' });
    const applied = await pa.applyMarksBatch(accountId, prepared.data.marksBatchId);
    expect(applied).toMatchObject({ ok: true, data: { state: 'partial' } });
    expect(saveGradeCourse).not.toHaveBeenCalled();
    if (!applied.ok) return;
    const skipped = pa.setMarksBatchItemSelected(accountId, applied.data.id, applied.data.items[0].id, false);
    expect(skipped).toMatchObject({ ok: true, data: { state: 'dismissed' } });
  });

  it('retries after an interrupted save without writing the course twice', async () => {
    const { accountId, pa, saveGradeCourse } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Set my marks target to 85.', 'marks');
    if (!prepared.ok || !prepared.data.marksBatchId) throw new Error('Expected proposal');
    saveGradeCourse.mockImplementationOnce(async (course) => {
      database!.saveGradeCourse(course);
      throw new Error('App closed after saving');
    });
    expect(await pa.applyMarksBatch(accountId, prepared.data.marksBatchId))
      .toMatchObject({ ok: true, data: { state: 'partial' } });
    expect(await pa.applyMarksBatch(accountId, prepared.data.marksBatchId))
      .toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(saveGradeCourse).toHaveBeenCalledTimes(1);
  });

  it('validates exact course, component, and score range', () => {
    const { accountId, course } = setup();
    const chatId = database!.createPaChat(accountId).id;
    const semesterId = database!.getCurrentSemester(accountId)!.id;
    const build = (actions: Parameters<typeof buildPaMarksBatch>[4]['actions']) =>
      buildPaMarksBatch(accountId, chatId, semesterId, 'Change marks', { clarification: '', actions }, [course]);
    expect(() => build([{ courseId: 'invented', componentId: '', field: 'targetPercent', value: '85' }]))
      .toThrow('existing course plan');
    expect(() => build([{ courseId: course.id, componentId: 'invented', field: 'componentScore', value: '20' }]))
      .toThrow('coursework component');
    expect(() => build([{ courseId: course.id, componentId: 'component-1', field: 'componentScore', value: '30' }]))
      .toThrow('cannot exceed');
    expect(() => build([{ courseId: course.id, componentId: '', field: 'targetPercent', value: '120' }]))
      .toThrow('between 0 and 100');
  });

  it('previews a coursework restructure and validates the final 100% split', async () => {
    const { accountId, course, pa, interpret } = setup();
    vi.mocked(interpret).mockResolvedValueOnce({ clarification: '', actions: [
      { courseId: course.id, componentId: 'component-1', field: 'componentWeight', value: '80' },
      { courseId: course.id, componentId: '', field: 'componentAdd', value: '{"name":"Quiz","weight":20}' },
      { courseId: course.id, componentId: '', field: 'creditHours', value: '4' },
    ] });
    const result = await pa.sendMessage(accountId, null,
      'Update my Marks coursework: Assignment 80%, add Quiz 20%, and use 4 credit hours.', 'marks');
    expect(result).toMatchObject({ ok: true, data: { marksBatchId: expect.any(String) } });
    if (!result.ok || !result.data.marksBatchId) return;
    const batch = database!.getPaMarksBatch(accountId, result.data.marksBatchId)!;
    expect(batch.items[0].after).toMatchObject({ creditHours: 4,
      components: [expect.objectContaining({ weight: 80 }), expect.objectContaining({ name: 'Quiz', weight: 20 })] });
    expect(database!.listGradeCourses(accountId)[0].components).toHaveLength(1);
    expect(await pa.applyMarksBatch(accountId, batch.id)).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(database!.listGradeCourses(accountId)[0].components).toHaveLength(2);
  });

  it('refuses an incomplete coursework split and supports a no-coursework final', () => {
    const { accountId, course } = setup();
    const chatId = database!.createPaChat(accountId).id;
    const semesterId = database!.getCurrentSemester(accountId)!.id;
    const build = (actions: Parameters<typeof buildPaMarksBatch>[4]['actions']) =>
      buildPaMarksBatch(accountId, chatId, semesterId, 'Edit assessment', { clarification: '', actions }, [course]);
    expect(() => build([{ courseId: course.id, componentId: 'component-1', field: 'componentWeight', value: '80' }]))
      .toThrow('add up to 100');
    const finalOnly = build([
      { courseId: course.id, componentId: '', field: 'finalExamWeight', value: '100' },
      { courseId: course.id, componentId: 'component-1', field: 'componentRemove', value: '' },
    ]);
    expect(finalOnly.items[0].after).toMatchObject({ finalExamWeight: 100, components: [] });
  });
});
