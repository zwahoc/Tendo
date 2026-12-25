// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import { PaService } from '../src/main/services/pa-service';
import type { PaFollowUp } from '../src/shared/pa';

describe('Mark all PA inbox items read', () => {
  let db: DatabaseService;
  afterEach(() => { db?.close(); });
  function setup() {
    db = new DatabaseService(':memory:');
    for (const id of ['profile-a', 'profile-b']) db.upsertAccount({ id, label: id, studentId: id,
      fullName: null, email: null, campusCode: null, deviceId: 'test', deviceModel: 'Test',
      encryptedPassword: 'test', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    db.setSelectedAccount('profile-a');
    const changed = vi.fn();
    const pa = new PaService(db, new PaCredentials(db, new TestCredentialCipher()), undefined, changed);
    const followUp: PaFollowUp = { id: 'delivered', accountId: 'profile-a', text: 'Synthetic reminder',
      condition: 'time', dueAt: '2026-10-01T00:00:00Z', courseCode: null, state: 'delivered',
      createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z',
      deliveredAt: '2026-10-01T00:00:00Z', readAt: null };
    return { pa, changed, followUp };
  }

  it('persists every unread item beyond display limits and preserves pending reminders and other Profiles', () => {
    const { pa, changed, followUp } = setup();
    for (let i = 0; i < 35; i++) db.savePaBrief({ accountId: 'profile-a', date: `synthetic-${i}`,
      text: 'Synthetic brief', modelId: 'test', generatedAt: followUp.createdAt, readAt: null });
    db.savePaBrief({ accountId: 'profile-b', date: 'other', text: 'Other Profile', modelId: 'test',
      generatedAt: followUp.createdAt, readAt: null });
    for (let i = 0; i < 205; i++) db.savePaFollowUp({ ...followUp, id: `delivered-${i}` });
    db.savePaFollowUp({ ...followUp, id: 'pending', state: 'pending', deliveredAt: null });
    db.savePaFollowUp({ ...followUp, id: 'dismissed', state: 'dismissed' });
    db.savePaFollowUp({ ...followUp, id: 'already-read', readAt: followUp.createdAt });
    db.savePaFollowUp({ ...followUp, id: 'other', accountId: 'profile-b' });
    expect(pa.markAllInboxRead('profile-a')).toMatchObject({ ok: true });
    expect(db.listPaBriefs('profile-a', 100).every((item) => item.readAt)).toBe(true);
    expect(db.listPaFollowUps('profile-a', 1000).filter((item) => item.state === 'delivered')
      .every((item) => item.readAt)).toBe(true);
    expect(db.getPaFollowUp('profile-a', 'pending')).toMatchObject({ state: 'pending', readAt: null });
    expect(db.getPaFollowUp('profile-a', 'dismissed')).toMatchObject({ state: 'dismissed', readAt: null });
    expect(db.getPaFollowUp('profile-b', 'other')?.readAt).toBeNull();
    expect(db.getPaBrief('profile-b', 'other')?.readAt).toBeNull();
    expect(db.getPaFollowUp('profile-a', 'already-read')?.readAt).toBe(followUp.createdAt);
    expect(changed).toHaveBeenCalledExactlyOnceWith('profile-a');
    const records = db.listWorkspaceRecords('profile-a');
    expect(records.filter((item) => item.entityType === 'pa_brief').every((item) => item.payload.readAt)).toBe(true);
    expect(records.find((item) => item.entityType === 'pa_followup' && item.entityId === 'delivered-0')?.payload.readAt).toBeTruthy();
    const firstReadAt = db.getPaFollowUp('profile-a', 'delivered-0')?.readAt;
    expect(pa.markAllInboxRead('profile-a').ok).toBe(true);
    expect(db.getPaFollowUp('profile-a', 'delivered-0')?.readAt).toBe(firstReadAt);
    expect(changed).toHaveBeenCalledOnce();
    db.savePaFollowUp({ ...followUp, id: 'arrived-later' });
    expect(db.getPaFollowUp('profile-a', 'arrived-later')?.readAt).toBeNull();
    expect(pa.markAllInboxRead('profile-b')).toMatchObject({ ok: false });
  });

  it('reports a failed write without queuing a Cloud update', () => {
    const { pa, changed } = setup();
    vi.spyOn(db, 'markAllPaInboxRead').mockImplementation(() => { throw new Error('Synthetic failure'); });
    expect(pa.markAllInboxRead('profile-a')).toMatchObject({ ok: false, code: 'INTERNAL' });
    expect(changed).not.toHaveBeenCalled();
  });
});
