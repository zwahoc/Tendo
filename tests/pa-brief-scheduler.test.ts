// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { PaBriefScheduler, paBriefClock } from '../src/main/services/pa-brief-scheduler';
import type { PaService } from '../src/main/services/pa-service';
import type { CloudService } from '../src/main/services/cloud-service';

describe('scheduled Tendo AI daily brief', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; });

  it('uses Malaysia time and catches up once after the chosen hour', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.savePaPreferences(accountId, { assistantName: 'Tendo AI', dailyBriefEnabled: true,
      dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '2026-09-24T00:00:00.000Z' });
    const now = new Date('2026-09-24T00:01:00.000Z');
    const clock = paBriefClock(now);
    expect(clock).toEqual({ date: '2026-09-24', time: '08:01' });
    const generateScheduledBrief = vi.fn().mockImplementation(async (_accountId: string, date: string) => {
      const brief = { accountId, date, text: 'Two classes today.', modelId: 'gemini-3.5-flash-lite',
        generatedAt: now.toISOString(), readAt: null };
      database!.savePaBrief(brief);
      return { ok: true, data: brief };
    });
    const notify = vi.fn();
    const cloud = { claimDailyBrief: vi.fn(), completeDailyBrief: vi.fn(), releaseDailyBrief: vi.fn() };
    const scheduler = new PaBriefScheduler(database, { generateScheduledBrief } as unknown as PaService,
      cloud as unknown as CloudService, { now: () => now, notify });
    await scheduler.scanNow();
    await scheduler.scanNow();
    expect(generateScheduledBrief).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(cloud.claimDailyBrief).not.toHaveBeenCalled();
  });

  it('keeps a brief in its Profile inbox when selection changes during generation', async () => {
    database = new DatabaseService(':memory:');
    const db = database;
    const accountId = '00000000-0000-4000-8000-000000000001';
    const otherAccountId = '00000000-0000-4000-8000-000000000002';
    const account = { id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active' as const, lastUsedAt: null };
    db.upsertAccount(account);
    db.upsertAccount({ ...account, id: otherAccountId, studentId: '24OTHER' });
    db.setSelectedAccount(accountId);
    const now = new Date('2026-09-24T00:01:00.000Z');
    db.savePaPreferences(accountId, { assistantName: 'Tendo AI', dailyBriefEnabled: true,
      dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: now.toISOString() });
    const generateScheduledBrief = vi.fn(async (_accountId: string, date: string) => {
      db.setSelectedAccount(otherAccountId);
      const brief = { accountId, date, text: 'Two classes today.', modelId: 'gemini-3.5-flash-lite',
        generatedAt: now.toISOString(), readAt: null } as const;
      db.savePaBrief(brief);
      return { ok: true as const, data: brief };
    });
    const notify = vi.fn();
    const cloud = { claimDailyBrief: vi.fn(), completeDailyBrief: vi.fn(), releaseDailyBrief: vi.fn() };
    const scheduler = new PaBriefScheduler(db, { generateScheduledBrief } as unknown as PaService,
      cloud as unknown as CloudService, { now: () => now, notify });

    await scheduler.scanNow();

    expect(db.getPaBrief(accountId, '2026-09-24')?.readAt).toBeNull();
    expect(db.getPaBrief(otherAccountId, '2026-09-24')).toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });

  it('defers to one Cloud claimant and releases failed generations', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.savePaPreferences(accountId, { assistantName: 'Tendo AI', dailyBriefEnabled: true,
      dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '2026-09-24T00:00:00.000Z' });
    database.saveCloudInstallationBinding({ projectUrl: 'https://example.supabase.co', projectRef: 'example',
      cloudUserId: '10000000-0000-4000-8000-000000000001', email: 'owner@example.test',
      cloudDeviceId: '30000000-0000-4000-8000-000000000001', generation: 1,
      syncPaused: false, initialCloudRestore: false, boundAt: '2026-09-24T00:00:00.000Z' });
    database.saveCloudLink({ accountId, cloudUserId: '10000000-0000-4000-8000-000000000001',
      cloudProfileId: '20000000-0000-4000-8000-000000000001',
      cloudDeviceId: '30000000-0000-4000-8000-000000000001', linkedAt: '2026-09-24T00:00:00.000Z' });
    const cloud = { claimDailyBrief: vi.fn().mockResolvedValue({ ok: true, data: { claimed: true, token: 'claim-token' } }),
      completeDailyBrief: vi.fn(), releaseDailyBrief: vi.fn().mockResolvedValue(undefined) };
    const generateScheduledBrief = vi.fn().mockResolvedValue({ ok: false, code: 'CONNECTIVITY', message: 'Offline' });
    const notify = vi.fn();
    const scheduler = new PaBriefScheduler(database, { generateScheduledBrief } as unknown as PaService,
      cloud as unknown as CloudService, { now: () => new Date('2026-09-24T00:01:00.000Z'), notify });
    await scheduler.scanNow();
    expect(cloud.claimDailyBrief).toHaveBeenCalledTimes(1);
    expect(cloud.releaseDailyBrief).toHaveBeenCalledWith(accountId, '2026-09-24', 'claim-token');
    expect(cloud.completeDailyBrief).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('can finish a Cloud claim after a brief was saved locally but completion failed', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.savePaPreferences(accountId, { assistantName: 'Tendo AI', dailyBriefEnabled: true,
      dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '2026-09-24T00:00:00.000Z' });
    database.saveCloudInstallationBinding({ projectUrl: 'https://example.supabase.co', projectRef: 'example',
      cloudUserId: '10000000-0000-4000-8000-000000000001', email: 'owner@example.test',
      cloudDeviceId: '30000000-0000-4000-8000-000000000001', generation: 1,
      syncPaused: false, initialCloudRestore: false, boundAt: '2026-09-24T00:00:00.000Z' });
    database.saveCloudLink({ accountId, cloudUserId: '10000000-0000-4000-8000-000000000001',
      cloudProfileId: '20000000-0000-4000-8000-000000000001',
      cloudDeviceId: '30000000-0000-4000-8000-000000000001', linkedAt: '2026-09-24T00:00:00.000Z' });
    const cloud = { claimDailyBrief: vi.fn().mockResolvedValue({ ok: true, data: { claimed: true, token: 'claim-token' } }),
      completeDailyBrief: vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true, data: true }),
      releaseDailyBrief: vi.fn() };
    const brief = { accountId, date: '2026-09-24', text: 'Your day is ready.', modelId: 'gemini-3.5-flash-lite',
      generatedAt: '2026-09-24T00:01:00.000Z', readAt: null };
    const generateScheduledBrief = vi.fn().mockImplementation(async () => {
      if (!database!.getPaBrief(accountId, brief.date)) database!.savePaBrief(brief);
      return { ok: true, data: brief };
    });
    const notify = vi.fn();
    const scheduler = new PaBriefScheduler(database, { generateScheduledBrief } as unknown as PaService,
      cloud as unknown as CloudService, { now: () => new Date('2026-09-24T00:01:00.000Z'), notify });
    await scheduler.scanNow();
    expect(notify).not.toHaveBeenCalled();
    await scheduler.scanNow();
    expect(cloud.completeDailyBrief).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
