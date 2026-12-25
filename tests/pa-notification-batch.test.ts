// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import { buildPaNotificationBatch } from '../src/main/services/pa-notification-batch';
import type { generatePaNotificationIntent } from '../src/main/services/pa-notification-intent';
import { PaService } from '../src/main/services/pa-service';
import type { TendoService } from '../src/main/services/tendo-service';
import type { NotificationPreferences } from '../src/shared/contracts';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../src/shared/reminder-preferences';

describe('Tendo AI reviewed notification settings', () => {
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
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const interpret = vi.fn().mockResolvedValue({ clarification: '', actions: [
      { field: 'attendanceEnabled', jsonValue: 'false' },
      { field: 'attendanceMinutesBeforeEnd', jsonValue: '[10,0]' },
    ] }) as typeof generatePaNotificationIntent;
    const saveNotificationPreferences = vi.fn(async (_accountId: string, preferences: NotificationPreferences) => {
      database!.saveNotificationPreferences(accountId, preferences);
      return { ok: true as const, data: database!.getNotificationPreferences(accountId) };
    });
    const service = { saveNotificationPreferences } as unknown as TendoService;
    const pa = new PaService(database, credentials, undefined, undefined, undefined, undefined,
      undefined, undefined, service, undefined, undefined, undefined, interpret);
    return { accountId, pa, interpret, saveNotificationPreferences };
  }

  it('previews all changed alerts and saves only after Apply', async () => {
    const { accountId, pa, saveNotificationPreferences } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Turn off attendance notifications and set reminders 10 minutes before class end.', 'courses');
    expect(prepared).toMatchObject({ ok: true, data: { notificationBatchId: expect.any(String) } });
    if (!prepared.ok || !prepared.data.notificationBatchId) return;
    expect(saveNotificationPreferences).not.toHaveBeenCalled();
    expect(database!.getNotificationPreferences(accountId).attendanceEnabled).toBe(true);
    const batch = database!.getPaNotificationBatch(accountId, prepared.data.notificationBatchId)!;
    expect(batch.after).toMatchObject({ attendanceEnabled: false, attendanceMinutesBeforeEnd: [10, 0] });
    expect(await pa.applyNotificationBatch(accountId, batch.id)).toMatchObject({ ok: true, data: { state: 'applied' } });
    expect(database!.getNotificationPreferences(accountId)).toMatchObject({ attendanceEnabled: false,
      attendanceMinutesBeforeEnd: [10, 0] });
  });

  it('rejects stale settings and leaves the new value intact', async () => {
    const { accountId, pa, saveNotificationPreferences } = setup();
    const prepared = await pa.sendMessage(accountId, null, 'Turn off attendance notifications.', 'courses');
    if (!prepared.ok || !prepared.data.notificationBatchId) throw new Error('Expected proposal');
    database!.saveNotificationPreferences(accountId, { ...DEFAULT_NOTIFICATION_PREFERENCES, warningEnabled: false });
    expect(await pa.applyNotificationBatch(accountId, prepared.data.notificationBatchId))
      .toMatchObject({ ok: true, data: { state: 'failed' } });
    expect(saveNotificationPreferences).not.toHaveBeenCalled();
    expect(database!.getNotificationPreferences(accountId).warningEnabled).toBe(false);
  });

  it('validates reminder arrays and rate ranges before a preview exists', () => {
    const before = DEFAULT_NOTIFICATION_PREFERENCES;
    const build = (actions: Parameters<typeof buildPaNotificationBatch>[3]['actions']) =>
      buildPaNotificationBatch('account-1', 'chat-1', 'Set alerts', { clarification: '', actions }, before);
    expect(() => build([{ field: 'attendanceMinutesBeforeEnd', jsonValue: '[10,10]' }]))
      .toThrow('appears twice');
    expect(() => build([{ field: 'customRate', jsonValue: '{"mode":"between","minimum":90,"maximum":80}' }]))
      .toThrow('Check the reminder times');
    expect(() => build([{ field: 'examReminders', jsonValue: JSON.stringify([
      { id: 'same', amount: 1, unit: 'days', atTime: '09:00' },
      { id: 'same', amount: 2, unit: 'hours', atTime: null },
    ]) }])).toThrow('different IDs');
  });
});
