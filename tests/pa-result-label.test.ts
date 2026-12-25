// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import type { generatePaResultLabelIntent } from '../src/main/services/pa-result-label-intent';
import { PaService } from '../src/main/services/pa-service';
import type { TendoService } from '../src/main/services/tendo-service';
import type { OfficialResults } from '../src/shared/contracts';

describe('Tendo AI result-term labels', () => {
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
    const results: OfficialResults = { current: [{ id: 'term-1', session: '202605', semesterCredits: '15',
      totalEarnedCredits: '60', examTypeCode: '', upstreamTermCode: '', gpa: '3.50', cgpa: '3.40',
      releaseDate: '2026-09-24', deanList: '', courses: [] }], history: [],
      updatedAt: new Date().toISOString(), source: 'cached' };
    database.saveOfficialResults(accountId, results);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const interpret = vi.fn().mockResolvedValue({ session: '202605', label: 'Year 2 Semester 1',
      clarification: '' }) as typeof generatePaResultLabelIntent;
    const saveResultTermLabel = vi.fn(async (input: { accountId: string; session: string; label: string }) => {
      database!.saveResultTermLabel(input.accountId, input.session, input.label);
      return { ok: true as const, data: { courses: [], settings: database!.getGradeSettings(accountId),
        officialResults: database!.getOfficialResults(accountId) } };
    });
    const service = { saveResultTermLabel } as unknown as TendoService;
    const pa = new PaService(database, credentials,
      undefined, undefined, undefined, undefined, undefined, undefined, service,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, interpret);
    return { accountId, pa, interpret, saveResultTermLabel };
  }

  it('reviews a custom term name without changing official GPA', async () => {
    const { accountId, pa, saveResultTermLabel } = setup();
    const prepared = await pa.sendMessage(accountId, null,
      'Rename my 202605 result term to Year 2 Semester 1.', 'marks');
    expect(prepared).toMatchObject({ ok: true, data: { resultLabelProposalId: expect.any(String) } });
    if (!prepared.ok || !prepared.data.resultLabelProposalId) return;
    expect(saveResultTermLabel).not.toHaveBeenCalled();
    const applied = await pa.applyResultLabelProposal(accountId, prepared.data.resultLabelProposalId);
    expect(applied).toMatchObject({ ok: true, data: { state: 'applied' } });
    const result = database!.getOfficialResults(accountId)!.current[0];
    expect(result.customLabel).toBe('Year 2 Semester 1');
    expect(result.gpa).toBe('3.50');
  });

  it('rejects an edit when the label changed after review', async () => {
    const { accountId, pa, saveResultTermLabel } = setup();
    const prepared = await pa.sendMessage(accountId, null,
      'Rename my 202605 result term to Year 2 Semester 1.', 'marks');
    if (!prepared.ok || !prepared.data.resultLabelProposalId) throw new Error('Expected proposal');
    database!.saveResultTermLabel(accountId, '202605', 'Updated elsewhere');
    expect(await pa.applyResultLabelProposal(accountId, prepared.data.resultLabelProposalId))
      .toMatchObject({ ok: true, data: { state: 'failed' } });
    expect(saveResultTermLabel).not.toHaveBeenCalled();
  });
});
