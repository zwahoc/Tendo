// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import { followUpIsDue, PaFollowUpScheduler } from '../src/main/services/pa-followup-scheduler';
import { PaService } from '../src/main/services/pa-service';
import type { CloudService } from '../src/main/services/cloud-service';
import type { ExamRecord } from '../src/shared/contracts';
import type { PaFollowUp } from '../src/shared/pa';

describe('PA follow-up delivery', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; vi.useRealTimers(); });

  function setup() {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-25T04:00:00.000Z'));
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const item: PaFollowUp = { id: '00000000-0000-4000-8000-000000000100', accountId,
      text: 'Print the exam slip', condition: 'time', dueAt: '2026-09-25T11:00:00+08:00',
      courseCode: null, state: 'pending', createdAt: '2026-09-24T00:00:00.000Z',
      updatedAt: '2026-09-24T00:00:00.000Z', deliveredAt: null, readAt: null };
    database.savePaFollowUp(item);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    const pa = new PaService(database, credentials);
    const cloud = {
      claimFollowUp: vi.fn().mockResolvedValue({ ok: true, data: { claimed: true, token: 'token-1' } }),
      completeFollowUp: vi.fn().mockResolvedValue({ ok: true, data: true }),
      releaseFollowUp: vi.fn().mockResolvedValue(undefined),
    } as unknown as Pick<CloudService, 'claimFollowUp' | 'completeFollowUp' | 'releaseFollowUp'>;
    const notify = vi.fn(); const onChanged = vi.fn();
    const scheduler = new PaFollowUpScheduler(database, pa, cloud, { notify, onChanged,
      now: () => new Date() });
    return { accountId, item, pa, cloud, notify, onChanged, scheduler };
  }

  it('fires a due local follow-up once and places it in the inbox', async () => {
    const { accountId, item, notify, scheduler } = setup();
    await scheduler.scanNow();
    await scheduler.scanNow();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(database!.getPaFollowUp(accountId, item.id)).toMatchObject({ state: 'delivered', readAt: null });
  });

  it('uses a Cloud claim when connected and leaves an unclaimed item pending', async () => {
    const { accountId, item, cloud, notify, scheduler } = setup();
    vi.spyOn(database!, 'getCloudInstallationBinding').mockReturnValue({} as never);
    vi.spyOn(database!, 'getCloudLink').mockReturnValue({} as never);
    vi.mocked(cloud.claimFollowUp).mockResolvedValueOnce({ ok: true, data: { claimed: false, token: null } });
    await scheduler.scanNow();
    expect(notify).not.toHaveBeenCalled();
    expect(database!.getPaFollowUp(accountId, item.id)?.state).toBe('pending');
    await scheduler.scanNow();
    expect(cloud.completeFollowUp).toHaveBeenCalledWith(accountId, item.id, 'token-1');
    expect(notify).toHaveBeenCalledOnce();
  });

  it('does not block a local reminder when Cloud is temporarily unreachable', async () => {
    const { accountId, item, cloud, notify, scheduler } = setup();
    vi.spyOn(database!, 'getCloudInstallationBinding').mockReturnValue({} as never);
    vi.spyOn(database!, 'getCloudLink').mockReturnValue({} as never);
    vi.mocked(cloud.claimFollowUp).mockResolvedValueOnce({ ok: false, code: 'CONNECTIVITY', message: 'Offline' });
    await scheduler.scanNow();
    expect(notify).toHaveBeenCalledOnce();
    expect(database!.getPaFollowUp(accountId, item.id)?.state).toBe('delivered');
  });

  it('still notifies locally when Cloud cannot confirm an owned follow-up claim', async () => {
    const { accountId, item, cloud, notify, scheduler } = setup();
    vi.spyOn(database!, 'getCloudInstallationBinding').mockReturnValue({} as never);
    vi.spyOn(database!, 'getCloudLink').mockReturnValue({} as never);
    vi.mocked(cloud.completeFollowUp).mockResolvedValueOnce({ ok: false, code: 'CONNECTIVITY', message: 'Offline' });
    await scheduler.scanNow();
    await scheduler.scanNow();
    expect(notify).toHaveBeenCalledOnce();
    expect(database!.getPaFollowUp(accountId, item.id)?.state).toBe('delivered');
  });

  it('preserves the delivered follow-up when selection changes during Cloud completion', async () => {
    const { accountId, item, cloud, notify, scheduler } = setup();
    const db = database!;
    const otherAccountId = '00000000-0000-4000-8000-000000000002';
    db.upsertAccount({ ...db.getPrivateAccount(accountId)!, id: otherAccountId, studentId: '24OTHER' });
    vi.spyOn(db, 'getCloudInstallationBinding').mockReturnValue({} as never);
    vi.spyOn(db, 'getCloudLink').mockReturnValue({} as never);
    vi.mocked(cloud.completeFollowUp).mockImplementationOnce(async () => {
      db.setSelectedAccount(otherAccountId);
      return { ok: true, data: true };
    });

    await scheduler.scanNow();

    expect(db.getPaFollowUp(accountId, item.id)).toMatchObject({ state: 'delivered', readAt: null });
    expect(db.getPaFollowUp(otherAccountId, item.id)).toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });

  it('waits for the requested official exam field', () => {
    const { accountId, item } = setup();
    const watching: PaFollowUp = { ...item, condition: 'exam_seating', dueAt: null, courseCode: 'BMXX1001' };
    expect(followUpIsDue(watching, database!, new Date())).toBe(false);
    const exam: ExamRecord = { id: 'exam-1', accountId, sessionDescription: 'Synthetic exam',
      candidateIndex: null, courseCode: 'BMXX1001', courseName: 'Synthetic subject',
      examDate: '2026-10-07', startTime: '14:00', durationMinutes: 120,
      summary: '', examCode: 'E1', paperCode: 'P1', venue: 'Hall A', seatingRange: null,
      observedAt: new Date().toISOString() };
    database!.saveExamRecord(exam);
    expect(followUpIsDue(watching, database!, new Date())).toBe(false);
    database!.saveExamRecord({ ...exam, seatingRange: '1-37' });
    expect(followUpIsDue(watching, database!, new Date())).toBe(true);
  });
});
