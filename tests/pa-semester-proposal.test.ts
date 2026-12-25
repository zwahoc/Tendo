// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import { PaService } from '../src/main/services/pa-service';
import type { generatePaSemesterIntent } from '../src/main/services/pa-semester-intent';
import type { TendoService } from '../src/main/services/tendo-service';
import type { PlannerItem } from '../src/shared/contracts';

describe('Tendo AI semester closure', () => {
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
    const current = database.getCurrentSemester(accountId)!;
    const planner: PlannerItem = { id: 'assignment-1', accountId, type: 'assignment', title: 'Research brief',
      courseCode: 'BMXX1001', dueDate: '2026-10-10', dueTime: '17:00', priority: 'medium', status: 'planned',
      notes: '', link: null, submissionUrl: null, attachmentPaths: [],
      createdAt: '2026-09-20T00:00:00.000Z', updatedAt: '2026-09-20T00:00:00.000Z' };
    database.savePlannerItem(planner);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const interpret = vi.fn().mockResolvedValue({ clarification: '', nextLabel: 'January 2027' }) as typeof generatePaSemesterIntent;
    const closeSemester = vi.fn(async (_accountId: string, nextLabel: string) => ({ ok: true as const,
      data: database!.closeSemester(accountId, nextLabel) }));
    const service = { closeSemester } as unknown as TendoService;
    const pa = new PaService(database, credentials, undefined, undefined, undefined, undefined,
      undefined, undefined, service, undefined, undefined, undefined, undefined, interpret);
    return { accountId, current, planner, pa, interpret, closeSemester };
  }

  it('requires an exact typed confirmation before closing and preserves the archive', async () => {
    const { accountId, current, pa, closeSemester } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Close this semester and start January 2027.', 'planner');
    expect(prepared).toMatchObject({ ok: true, data: { semesterProposalId: expect.any(String) } });
    if (!prepared.ok || !prepared.data.semesterProposalId) return;
    const proposal = database!.getPaSemesterProposal(accountId, prepared.data.semesterProposalId)!;
    expect(proposal.counts.plannerItems).toBe(1);
    expect(closeSemester).not.toHaveBeenCalled();
    expect(await pa.applySemesterProposal(accountId, proposal.id, 'CLOSE THE SEMESTER'))
      .toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(closeSemester).not.toHaveBeenCalled();
    expect(await pa.applySemesterProposal(accountId, proposal.id, `CLOSE ${current.label}`))
      .toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(database!.getCurrentSemester(accountId)?.label).toBe('January 2027');
    expect(database!.getSemesterArchive(accountId, current.id)?.plannerItems).toHaveLength(1);
  });

  it('refuses a stale preview after a Planner item changes', async () => {
    const { accountId, current, planner, pa, closeSemester } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Close this semester and start January 2027.', 'planner');
    if (!prepared.ok || !prepared.data.semesterProposalId) throw new Error('Expected proposal');
    database!.savePlannerItem({ ...planner, title: 'Updated brief', updatedAt: '2026-09-25T01:00:00.000Z' });
    const result = await pa.applySemesterProposal(accountId, prepared.data.semesterProposalId, `CLOSE ${current.label}`);
    expect(result).toMatchObject({ ok: true, data: { state: 'failed', error: expect.stringContaining('changed since review') } });
    expect(closeSemester).not.toHaveBeenCalled();
    expect(database!.getCurrentSemester(accountId)?.id).toBe(current.id);
  });

  it('recognizes an interrupted closure without closing the new semester again', async () => {
    const { accountId, current, pa, closeSemester } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Close this semester and start January 2027.', 'planner');
    if (!prepared.ok || !prepared.data.semesterProposalId) throw new Error('Expected proposal');
    closeSemester.mockImplementationOnce(async (_accountId, label) => {
      database!.closeSemester(accountId, label);
      throw new Error('App closed after commit');
    });
    expect(await pa.applySemesterProposal(accountId, prepared.data.semesterProposalId, `CLOSE ${current.label}`))
      .toMatchObject({ ok: true, data: { state: 'failed' } });
    expect(await pa.applySemesterProposal(accountId, prepared.data.semesterProposalId, `CLOSE ${current.label}`))
      .toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(closeSemester).toHaveBeenCalledTimes(1);
    expect(database!.listSemesters(accountId)).toHaveLength(2);
  });

  it('asks for a new label instead of guessing one', async () => {
    const { accountId, pa, interpret } = setup();
    vi.mocked(interpret).mockResolvedValueOnce({ clarification: 'What should the new semester be called?', nextLabel: '' });
    const result = await pa.sendMessage(accountId, null, 'Close the semester.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { modelId: 'Tendo local' } });
    if (!result.ok) return;
    expect(database!.listPaSemesterProposals(accountId, result.data.chatId)).toHaveLength(0);
  });
});
