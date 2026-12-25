// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../src/shared/reminder-preferences';

describe('PA review replacement transaction', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; });

  it('keeps old reviews pending unless every replacement is present, then retires them together', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null,
      email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac',
      encryptedPassword: 'encrypted', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const chatId = database.createPaChat(accountId).id;
    const settings = { priorCgpa: 3, totalEarnedCredits: 80, transferredCredits: 0, otherUngradedCredits: 0 };
    const grade = { id: 'grade-old', accountId, chatId, semesterId: 'semester-1',
      createdAt: '2026-10-01T00:00:00Z', state: 'pending' as const,
      before: settings, after: { ...settings, priorCgpa: 3.2 }, error: null };
    const notification = { id: 'notice-old', accountId, chatId, prompt: 'Change alerts',
      createdAt: '2026-10-01T00:00:00Z', state: 'pending' as const,
      before: DEFAULT_NOTIFICATION_PREFERENCES, after: DEFAULT_NOTIFICATION_PREFERENCES, error: null };
    database.savePaGradeSettingsProposal(grade);
    database.savePaGradeSettingsProposal({ ...grade, id: 'grade-new', after: { ...settings, priorCgpa: 3.4 } });
    database.savePaNotificationBatch(notification);
    const replacements = [
      { kind: 'gradeSettingsProposal' as const, oldId: 'grade-old', newId: 'grade-new' },
      { kind: 'notificationBatch' as const, oldId: 'notice-old', newId: 'notice-new' },
    ];
    expect(database.supersedePaReviews(accountId, chatId, replacements)).toBe(false);
    expect(database.getPaGradeSettingsProposal(accountId, 'grade-old')?.state).toBe('pending');
    expect(database.getPaNotificationBatch(accountId, 'notice-old')?.state).toBe('pending');
    database.savePaNotificationBatch({ ...notification, id: 'notice-new' });
    expect(database.supersedePaReviews(accountId, chatId, replacements)).toBe(true);
    expect(database.getPaGradeSettingsProposal(accountId, 'grade-old')).toMatchObject({
      state: 'dismissed', supersededBy: 'grade-new',
    });
    expect(database.getPaNotificationBatch(accountId, 'notice-old')).toMatchObject({
      state: 'dismissed', supersededBy: 'notice-new',
    });
    expect(database.getPaGradeSettingsProposal(accountId, 'grade-new')?.state).toBe('pending');
    expect(database.getPaNotificationBatch(accountId, 'notice-new')?.state).toBe('pending');
  });
});
