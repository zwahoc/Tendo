// @vitest-environment node
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import type { generatePaAttachmentIntent } from '../src/main/services/pa-attachment-intent';
import { PaCredentials } from '../src/main/services/pa-credentials';
import { PaService } from '../src/main/services/pa-service';
import type { TendoService } from '../src/main/services/tendo-service';
import type { PlannerItem } from '../src/shared/contracts';

const selectedTestFile = fileURLToPath(import.meta.url);

describe('Tendo AI local Planner attachment', () => {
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
    const planner: PlannerItem = { id: 'assignment-1', accountId, type: 'assignment', title: 'Research brief',
      courseCode: 'BMXX1001', dueDate: '2026-10-10', dueTime: '17:00', priority: 'medium', status: 'planned',
      notes: '', link: null, submissionUrl: null, attachmentPaths: [],
      createdAt: '2026-09-20T00:00:00.000Z', updatedAt: '2026-09-20T00:00:00.000Z' };
    database.savePlannerItem(planner);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const interpret = vi.fn().mockResolvedValue({ plannerItemId: planner.id, clarification: '' }) as typeof generatePaAttachmentIntent;
    const savePlannerItem = vi.fn(async (item: PlannerItem) => {
      database!.savePlannerItem(item);
      return { ok: true as const, data: database!.listPlannerItems(accountId) };
    });
    const service = { savePlannerItem } as unknown as TendoService;
    const pa = new PaService(database, credentials, undefined, undefined, undefined, undefined,
      undefined, undefined, service, undefined, undefined, undefined, undefined, undefined, undefined, interpret);
    return { accountId, planner, pa, interpret, savePlannerItem };
  }

  it('requires an explicit file choice and Planner Apply before adding the reference', async () => {
    const { accountId, planner, pa, savePlannerItem } = setup();
    const answer = await pa.sendMessage(accountId, null, 'Attach a file to my assignment item.', 'planner');
    expect(answer).toMatchObject({ ok: true, data: { attachmentRequestId: expect.any(String) } });
    if (!answer.ok || !answer.data.attachmentRequestId) return;
    expect(database!.getPlannerItem(accountId, planner.id)?.attachmentPaths).toEqual([]);
    const prepared = await pa.prepareAttachmentRequest(accountId, answer.data.attachmentRequestId, [selectedTestFile]);
    expect(prepared).toMatchObject({ ok: true, data: { batch: { state: 'pending' } } });
    if (!prepared.ok) return;
    expect(savePlannerItem).not.toHaveBeenCalled();
    expect(prepared.data.batch.items[0].after?.attachmentPaths).toEqual([selectedTestFile]);
    expect(await pa.applyPlannerBatch(accountId, prepared.data.batch.id, ''))
      .toMatchObject({ ok: true, data: { state: 'applied' } });
    const saved = database!.getPlannerItem(accountId, planner.id)!;
    expect(saved.attachmentPaths).toEqual([selectedTestFile]);
    expect(saved.attachmentReferences).toEqual([expect.objectContaining({
      path: selectedTestFile, filename: 'pa-attachment-request.test.ts', accessible: true,
      sourceDeviceId: expect.any(String), sourceDeviceLabel: expect.any(String),
    })]);
  });

  it('refuses a changed target or a missing file', async () => {
    const { accountId, planner, pa } = setup();
    const answer = await pa.sendMessage(accountId, null, 'Attach a file to my assignment item.', 'planner');
    if (!answer.ok || !answer.data.attachmentRequestId) throw new Error('Expected request');
    const id = answer.data.attachmentRequestId;
    expect(await pa.prepareAttachmentRequest(accountId, id, ['/not/a/real/file.pdf']))
      .toMatchObject({ ok: false, code: 'VALIDATION' });
    database!.savePlannerItem({ ...planner, title: 'Changed brief', updatedAt: '2026-09-25T01:00:00.000Z' });
    expect(await pa.prepareAttachmentRequest(accountId, id, [selectedTestFile]))
      .toMatchObject({ ok: false, code: 'VALIDATION' });
  });

  it('does not let another Profile use the file request', async () => {
    const { accountId, pa } = setup();
    const answer = await pa.sendMessage(accountId, null, 'Attach a file to my assignment item.', 'planner');
    if (!answer.ok || !answer.data.attachmentRequestId) throw new Error('Expected request');
    expect(await pa.prepareAttachmentRequest('00000000-0000-4000-8000-000000000002',
      answer.data.attachmentRequestId, [selectedTestFile])).toMatchObject({ ok: false });
  });

  it('creates one preview if two picker results arrive together', async () => {
    const { accountId, pa } = setup();
    const answer = await pa.sendMessage(accountId, null, 'Attach a file to my assignment item.', 'planner');
    if (!answer.ok || !answer.data.attachmentRequestId) throw new Error('Expected request');
    const results = await Promise.all([
      pa.prepareAttachmentRequest(accountId, answer.data.attachmentRequestId, [selectedTestFile]),
      pa.prepareAttachmentRequest(accountId, answer.data.attachmentRequestId, [selectedTestFile]),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(database!.listPaPlannerBatches(accountId, answer.data.chatId)).toHaveLength(1);
  });
});
