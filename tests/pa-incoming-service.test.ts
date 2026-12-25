// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import type { extractPaIncomingFile, interpretPaIncomingText } from '../src/main/services/pa-incoming-model';
import { PaService } from '../src/main/services/pa-service';
import type { TendoService } from '../src/main/services/tendo-service';
import type { PlannerItem } from '../src/shared/contracts';

describe('Tendo AI incoming information review', () => {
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
    const planner: PlannerItem = { id: 'assignment-1', accountId, type: 'assignment', title: 'Example brief',
      courseCode: 'BMXX1001', dueDate: '2026-10-10', dueTime: '17:00', priority: 'medium', status: 'planned',
      notes: '', link: null, submissionUrl: null, attachmentPaths: [],
      createdAt: '2026-09-20T00:00:00.000Z', updatedAt: '2026-09-20T00:00:00.000Z' };
    database.savePlannerItem(planner);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const extract = vi.fn().mockResolvedValue('The Example brief deadline is extended to 12 October 2026.') as typeof extractPaIncomingFile;
    const interpret = vi.fn().mockResolvedValue({ summary: 'The Example brief deadline moved.', clarification: '',
      actions: [{ kind: 'update', targetId: planner.id, evidence: 'deadline is extended to 12 October 2026',
        fields: [{ field: 'dueDate', value: '2026-10-12' }] }],
    }) as typeof interpretPaIncomingText;
    const savePlannerItem = vi.fn(async (item: PlannerItem) => {
      database!.savePlannerItem(item);
      return { ok: true as const, data: database!.listPlannerItems(accountId) };
    });
    const service = { savePlannerItem } as unknown as TendoService;
    const pa = new PaService(database, credentials, undefined, undefined, undefined, undefined,
      undefined, undefined, service, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, extract, interpret);
    return { accountId, planner, pa, extract, interpret, savePlannerItem };
  }

  it('prefers a matching existing Planner item and waits for Apply', async () => {
    const { accountId, planner, pa, savePlannerItem } = setup();
    const result = await pa.handleIncoming(accountId, null, {
      kind: 'text', text: 'The Example brief deadline is extended to 12 October 2026.',
    });
    expect(result).toMatchObject({ ok: true, data: { plannerBatchId: expect.any(String) } });
    if (!result.ok || !result.data.plannerBatchId) return;
    const batch = database!.getPaPlannerBatch(accountId, result.data.plannerBatchId)!;
    expect(batch.items[0]).toMatchObject({ kind: 'save', before: { id: planner.id }, after: { dueDate: '2026-10-12' } });
    expect(savePlannerItem).not.toHaveBeenCalled();
    expect(database!.getPlannerItem(accountId, planner.id)?.dueDate).toBe('2026-10-10');
    expect(await pa.applyPlannerBatch(accountId, batch.id, '')).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(database!.getPlannerItem(accountId, planner.id)?.dueDate).toBe('2026-10-12');
  });

  it('reads a selected file once and stores only its name in the user turn', async () => {
    const { accountId, pa, extract } = setup();
    const bytes = Buffer.from('synthetic file bytes');
    const result = await pa.handleIncoming(accountId, null, {
      kind: 'file', filename: 'notice.pdf', mimeType: 'application/pdf', bytes,
    });
    expect(result).toMatchObject({ ok: true, data: { plannerBatchId: expect.any(String) } });
    expect(extract).toHaveBeenCalledWith('test-key', 'application/pdf', bytes);
    if (!result.ok) return;
    const turns = database!.listPaMessages(accountId, result.data.chatId);
    expect(turns[0].text).toBe('Review selected file: notice.pdf');
    expect(turns[0].text).not.toContain(bytes.toString());
  });

  it('asks for a date decision without creating a Planner change', async () => {
    const { accountId, pa, interpret } = setup();
    vi.mocked(interpret).mockResolvedValueOnce({ summary: 'A deadline was announced.',
      clarification: 'Which Friday does the notice mean?', actions: [] });
    const result = await pa.handleIncoming(accountId, null, { kind: 'text', text: 'Assignment due Friday.' });
    expect(result).toMatchObject({ ok: true, data: { modelId: expect.any(String) } });
    if (!result.ok) return;
    expect(result.data.plannerBatchId).toBeUndefined();
    expect(database!.listPaPlannerBatches(accountId, result.data.chatId)).toHaveLength(0);
  });

  it('does not interpret a selected file with no academic text as a Planner task', async () => {
    const { accountId, pa, extract, interpret } = setup();
    vi.mocked(extract).mockResolvedValueOnce('No relevant academic text found');
    const result = await pa.handleIncoming(accountId, null, {
      kind: 'file', filename: 'unrelated.png', mimeType: 'image/png', bytes: Buffer.from('synthetic image bytes'),
    });
    expect(result.ok).toBe(true);
    expect(interpret).not.toHaveBeenCalled();
    if (!result.ok) return;
    expect(result.data.plannerBatchId).toBeUndefined();
    expect(result.data.messages.at(-1)?.text).toMatch(/could not find an academic announcement/i);
    expect(database!.listPaPlannerBatches(accountId, result.data.chatId)).toHaveLength(0);
  });
});
