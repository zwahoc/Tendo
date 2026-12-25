// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import type { generatePaGradeSettingsIntent } from '../src/main/services/pa-grade-settings-intent';
import { buildPaGradeSettingsProposal } from '../src/main/services/pa-grade-settings-proposal';
import { PaService } from '../src/main/services/pa-service';
import type { TendoService } from '../src/main/services/tendo-service';
import type { GradeSettings } from '../src/shared/contracts';

describe('Tendo AI Marks baseline review', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; vi.useRealTimers(); });

  function setup() {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-25T00:00:00.000Z'));
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const before: GradeSettings = { priorCgpa: 3.5, totalEarnedCredits: 60,
      transferredCredits: 3, otherUngradedCredits: 0 };
    database.saveGradeSettings(accountId, before);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const interpret = vi.fn().mockResolvedValue({ clarification: '', priorCgpa: '3.6',
      totalEarnedCredits: '62', transferredCredits: '', otherUngradedCredits: '' }) as typeof generatePaGradeSettingsIntent;
    const saveGradeSettings = vi.fn(async (_accountId: string, value: GradeSettings) => {
      database!.saveGradeSettings(accountId, value);
      return { ok: true as const, data: { courses: [], settings: value, officialResults: null } };
    });
    const service = { saveGradeSettings } as unknown as TendoService;
    const pa = new PaService(database, credentials,
      undefined, undefined, undefined, undefined, undefined, undefined, service,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, interpret);
    return { accountId, before, pa, interpret, saveGradeSettings };
  }

  it('previews the exact baseline and saves only after Apply', async () => {
    const { accountId, before, pa, saveGradeSettings } = setup();
    const prepared = await pa.sendMessage(accountId, null,
      'Set my prior CGPA to 3.6 and total earned credits to 62.', 'marks');
    expect(prepared).toMatchObject({ ok: true, data: { gradeSettingsProposalId: expect.any(String) } });
    if (!prepared.ok || !prepared.data.gradeSettingsProposalId) return;
    expect(database!.getGradeSettings(accountId)).toEqual(before);
    expect(saveGradeSettings).not.toHaveBeenCalled();
    const applied = await pa.applyGradeSettingsProposal(accountId, prepared.data.gradeSettingsProposalId);
    expect(applied).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(database!.getGradeSettings(accountId)).toEqual({ ...before, priorCgpa: 3.6, totalEarnedCredits: 62 });
  });

  it('refuses a stale baseline and invalid excluded-credit totals', async () => {
    const { accountId, before, pa, saveGradeSettings } = setup();
    const prepared = await pa.sendMessage(accountId, null,
      'Set my prior CGPA to 3.6 and total earned credits to 62.', 'marks');
    if (!prepared.ok || !prepared.data.gradeSettingsProposalId) throw new Error('Expected proposal');
    database!.saveGradeSettings(accountId, { ...before, priorCgpa: 3.7 });
    expect(await pa.applyGradeSettingsProposal(accountId, prepared.data.gradeSettingsProposalId))
      .toMatchObject({ ok: true, data: { state: 'failed' } });
    expect(saveGradeSettings).not.toHaveBeenCalled();
    const chatId = database!.createPaChat(accountId).id;
    const semesterId = database!.getCurrentSemester(accountId)!.id;
    expect(() => buildPaGradeSettingsProposal(accountId, chatId, semesterId, {
      clarification: '', priorCgpa: '', totalEarnedCredits: '2', transferredCredits: '3', otherUngradedCredits: '',
    }, before)).toThrow('Excluded credits');
  });
});
