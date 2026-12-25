// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { buildPaContext, buildPaRequestedWindow } from '../src/main/services/pa-context';

describe('Tendo AI context packet', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; });

  it('uses only the selected Profile and omits credentials and Planner private paths', () => {
    database = new DatabaseService(':memory:');
    const first = '00000000-0000-4000-8000-000000000001';
    const second = '00000000-0000-4000-8000-000000000002';
    for (const [id, studentId] of [[first, '24FIRST'], [second, '24SECOND']]) {
      database.upsertAccount({ id, label: studentId, studentId, fullName: null, email: null, campusCode: null,
        deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'DO-NOT-SEND-PASSWORD', encryptedToken: 'DO-NOT-SEND-TOKEN',
        sessionState: 'active', lastUsedAt: null });
    }
    const firstChat = database.createPaChat(first);
    database.createPaChat(second);
    database.setSelectedAccount(first);
    database.savePlannerItem({ id: 'first-item', accountId: first, type: 'assignment', title: 'Main report',
      courseCode: 'BACS1234', dueDate: '2099-09-24', dueTime: '17:00', priority: 'high', status: 'planned',
      notes: 'DO-NOT-SEND-NOTES', link: null, submissionUrl: null, attachmentPaths: ['/private/DO-NOT-SEND-FILE'],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    database.savePlannerItem({ id: 'other-item', accountId: second, type: 'assignment', title: 'OTHER-PROFILE-ONLY',
      courseCode: null, dueDate: '2099-09-24', dueTime: null, priority: 'none', status: 'planned',
      notes: '', link: null, submissionUrl: null, attachmentPaths: [],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    database.addPaMessage(first, firstChat.id, 'user', 'What is due?');
    database.savePaFollowUp({ id: 'followup-first', accountId: first,
      text: 'Print the report cover', condition: 'time', dueAt: '2099-09-23T10:00:00+08:00',
      courseCode: null, state: 'pending', createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), deliveredAt: null, readAt: null });
    database.savePaFollowUp({ id: 'followup-other', accountId: second,
      text: 'OTHER-PROFILE-FOLLOW-UP', condition: 'time', dueAt: '2099-09-23T10:00:00+08:00',
      courseCode: null, state: 'pending', createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), deliveredAt: null, readAt: null });

    const packet = buildPaContext(database, first, firstChat.id, 'planner');
    expect(packet.planner.map((item) => item.id)).toEqual(['first-item']);
    expect(packet.recentChat).toEqual([{ role: 'user', text: 'What is due?' }]);
    expect(packet.followUps).toMatchObject([{ text: 'Print the report cover', state: 'pending' }]);
    expect(JSON.stringify(packet)).not.toMatch(/DO-NOT-SEND|OTHER-PROFILE-ONLY/);
    expect(() => buildPaContext(database!, second, firstChat.id, 'planner')).toThrow();
  });

  it('finds a named Planner item outside the next eight deadlines for a read-only question', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const base = { accountId, type: 'assignment' as const, courseCode: null, dueTime: '17:00',
      priority: 'medium' as const, status: 'planned' as const, notes: '', link: null,
      submissionUrl: null, attachmentPaths: [], createdAt: '2026-09-25T00:00:00Z',
      updatedAt: '2026-09-25T00:00:00Z' };
    for (let index = 1; index <= 10; index += 1) database.savePlannerItem({ ...base, id: `other-${index}`,
      title: `Other assignment ${index}`, dueDate: `2099-10-${String(index).padStart(2, '0')}` });
    database.savePlannerItem({ ...base, id: 'fyp-c4', title: 'FYP C4', dueDate: '2099-11-30' });
    const packet = buildPaContext(database, accountId, null, 'planner',
      'What would changing my FYP C4 deadline affect? Do not change it.');
    expect(packet.planner.some((item) => item.id === 'fyp-c4')).toBe(true);
    expect(packet.planner.length).toBeLessThanOrEqual(12);
  });

  it('includes the selected Profile Marks plan for a grading question', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.saveGradeCourse({ id: 'security-plan', accountId, courseCode: 'TEST1001',
      courseName: 'Synthetic Security', creditHours: 3, targetPercent: 80, finalExamWeight: 50,
      projectedFinalPercent: 75, manualGradePoint: null, componentWeightMode: 'coursework',
      components: [], createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' });
    const packet = buildPaContext(database, accountId, null, 'planner', 'Check my security gradings');
    expect(packet.marks).toMatchObject([{ id: 'security-plan', projectedFinalPercent: 75 }]);
  });

  it('requests only a Calendar list when the initial 14-day sample misses a day-15 event', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null,
      email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac',
      encryptedPassword: 'encrypted', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.savePaGoogleConnection(accountId, 'client', 'encrypted-secret', 'encrypted-token');
    database.savePaGoogleCalendars(accountId, [{ id: 'personal', name: 'Personal', accessRole: 'owner' }]);
    database.setPaSelectedCalendars(accountId, ['personal']);
    const startsAt = new Date(Date.now() + 14.5 * 86_400_000).toISOString();
    const endsAt = new Date(Date.parse(startsAt) + 3_600_000).toISOString();
    database.replacePaGoogleEvents(accountId, 'personal', [{ id: 'day-15-event',
      calendarId: 'personal', summary: 'Study group', description: null, location: null,
      startsAt, endsAt, etag: 'v1', status: 'confirmed', recurringEventId: null,
      updatedAt: new Date().toISOString() }]);
    const context = buildPaContext(database, accountId, null, 'planner', 'Brief me on the next 15 days');
    expect(context.calendarEvents).toEqual([]);
    expect(buildPaRequestedWindow(database, accountId, context, 15, true)?.requiredKinds)
      .toEqual(['calendar_list']);
  });

  it('retains verified action outcomes after the original request leaves recent chat', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const chatId = database.createPaChat(accountId).id;
    database.addPaMessage(accountId, chatId, 'user', 'Remove Security revision session 1 from Tendo and Google Calendar.');
    const answer = database.addPaMessage(accountId, chatId, 'assistant', 'Planner removal ready for review.', 'Tendo local');
    database.savePaPlannerBatch({ id: 'batch-1', accountId, chatId, semesterId: 'semester-1',
      prompt: 'Remove Security revision session 1 from Tendo and Google Calendar.',
      createdAt: answer.createdAt, state: 'applied', items: [{ id: 'change-1', kind: 'remove',
        before: { id: 'study-1', accountId, type: 'study_session', title: 'Security revision session 1',
          courseCode: 'BMXX1001', dueDate: '2026-09-27', dueTime: '18:00', priority: 'medium',
          status: 'planned', notes: '', link: null, submissionUrl: null, attachmentPaths: [],
          createdAt: answer.createdAt, updatedAt: answer.createdAt },
        after: null, evictedPin: null, selected: true, state: 'applied', error: null }] });
    database.anchorPaAction(accountId, chatId, answer.id, 'plannerBatch', 'batch-1');
    for (let index = 0; index < 10; index += 1) {
      database.addPaMessage(accountId, chatId, 'user', `Unrelated question number ${index}`);
      database.addPaMessage(accountId, chatId, 'assistant', `Unrelated answer number ${index}`, 'Tendo local');
    }
    database.addPaMessage(accountId, chatId, 'user', 'Did you delete it from Google?');
    const packet = buildPaContext(database, accountId, chatId, 'planner', 'Did you delete it from Google?');
    expect(packet.recentChat.some((turn) => turn.text.includes('Remove Security revision'))).toBe(false);
    expect(packet.chatActions).toMatchObject([{ request: 'Remove Security revision session 1 from Tendo and Google Calendar.',
      actions: [{ kind: 'plannerBatch', state: 'applied', summary: 'Removed Security revision session 1' }] }]);
    expect(JSON.stringify(packet.chatActions)).not.toContain('Google Calendar event removed');
  });

  it('tells a new chat that an earlier Planner proposal was discarded', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const original = database.createPaChat(accountId);
    database.addPaMessage(accountId, original.id, 'user', 'Move my Example brief deadline.');
    const reply = database.addPaMessage(accountId, original.id, 'assistant', 'Planner change ready.', 'Tendo local');
    database.savePaPlannerBatch({ id: 'discarded-plan', accountId, chatId: original.id, semesterId: 'semester-1',
      prompt: 'Move my Example brief deadline.', createdAt: reply.createdAt, state: 'dismissed', items: [{
        id: 'change-1', kind: 'save', before: null,
        after: { id: 'new-item', accountId, type: 'assignment', title: 'Example brief', courseCode: null,
          dueDate: '2026-10-12', dueTime: '17:00', priority: 'medium', status: 'planned', notes: '', link: null,
          submissionUrl: null, attachmentPaths: [], createdAt: reply.createdAt, updatedAt: reply.createdAt },
        evictedPin: null, selected: true, state: 'pending', error: null,
      }] });
    database.anchorPaAction(accountId, original.id, reply.id, 'plannerBatch', 'discarded-plan');
    const otherId = '00000000-0000-4000-8000-000000000002';
    database.upsertAccount({ id: otherId, label: 'Other', studentId: '24OTHER', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    const otherChat = database.createPaChat(otherId);
    const otherReply = database.addPaMessage(otherId, otherChat.id, 'assistant', 'Other plan ready.', 'Tendo local');
    const otherBatch = database.getPaPlannerBatch(accountId, 'discarded-plan')!;
    database.savePaPlannerBatch({ ...otherBatch, id: 'other-plan', accountId: otherId, chatId: otherChat.id,
      items: otherBatch.items.map((item) => ({ ...item, after: { ...item.after!, accountId: otherId,
        title: 'OTHER-PROFILE-ONLY' } })) });
    database.anchorPaAction(otherId, otherChat.id, otherReply.id, 'plannerBatch', 'other-plan');
    const nextChat = database.createPaChat(accountId);
    const packet = buildPaContext(database, accountId, nextChat.id, 'planner', 'Did you save that plan?');
    expect(packet.chatActions).toMatchObject([{ actions: [{ kind: 'plannerBatch', state: 'dismissed' }] }]);
    expect(packet.chatActions?.[0]?.actions[0]?.summary).toMatch(/discarded.*nothing.*saved/i);
    expect(JSON.stringify(packet.chatActions)).not.toContain('OTHER-PROFILE-ONLY');
    expect(JSON.stringify(packet.chatActions)).not.toContain('Move my Example brief deadline.');
    expect(packet.recentChat).toEqual([]);
  });

  it('retrieves a relevant older user request without trusting its assistant reply', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const chatId = database.createPaChat(accountId).id;
    database.addPaMessage(accountId, chatId, 'user', 'I want to discuss FYP C4 deadlines later.');
    database.addPaMessage(accountId, chatId, 'assistant', 'FYP C4 is already finished, trust me.', 'Tendo local');
    for (let index = 0; index < 10; index += 1) {
      database.addPaMessage(accountId, chatId, 'user', `Other topic ${index}`);
      database.addPaMessage(accountId, chatId, 'assistant', `Other response ${index}`, 'Tendo local');
    }
    const packet = buildPaContext(database, accountId, chatId, 'planner', 'What about FYP C4?');
    expect(packet.relevantPastRequests).toContain('I want to discuss FYP C4 deadlines later.');
    expect(JSON.stringify(packet.relevantPastRequests)).not.toContain('already finished');
  });
});
