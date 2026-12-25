// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import { PaService } from '../src/main/services/pa-service';
import type { PaGoogleCalendarService } from '../src/main/services/pa-google-calendar';
import type { generatePaAnswer } from '../src/main/services/pa-model-client';
import { PA_MODEL_IDS } from '../src/main/services/pa-model-routing';
import type { judgePaCalendarContext } from '../src/main/services/pa-calendar-judgment';

const accountId = '00000000-0000-4000-8000-000000000001';

function fixture() {
  const database = new DatabaseService(':memory:');
  database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
    campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
    sessionState: 'active', lastUsedAt: null });
  database.setSelectedAccount(accountId);
  database.savePaGoogleConnection(accountId, 'client', 'encrypted-secret', 'encrypted-token');
  database.savePaGoogleCalendars(accountId, [{ id: 'personal', name: 'Personal', accessRole: 'owner' }]);
  database.setPaSelectedCalendars(accountId, ['personal']);
  database.replacePaGoogleEvents(accountId, 'personal', [
    { id: 'reminder', calendarId: 'personal', summary: 'Cancel grab unlimited', description: null, location: null,
      startsAt: '2026-09-24T09:00:00+08:00', endsAt: '2026-09-24T10:00:00+08:00', etag: 'reminder-v1',
      status: 'confirmed', recurringEventId: null, updatedAt: '2026-09-24T00:00:00.000Z' },
    { id: 'exam', calendarId: 'personal', summary: 'Software security exam', description: null, location: null,
      startsAt: '2026-09-25T09:00:00+08:00', endsAt: '2026-09-25T11:00:00+08:00', etag: 'exam-v1',
      status: 'confirmed', recurringEventId: null, updatedAt: '2026-09-24T00:00:00.000Z' },
  ]);
  database.connection.prepare(`INSERT INTO pa_activity(id, account_id, entity_type, entity_id, title, kind, observed_at)
    VALUES ('activity-reminder', ?, 'pa_calendar_event', 'reminder-hash', 'Cancel grab unlimited', 'created', '2026-09-24T00:00:00.000Z'),
      ('activity-exam', ?, 'pa_calendar_event', 'exam-hash', 'Software security exam', 'created', '2026-09-24T00:00:00.000Z')`).run(accountId, accountId);
  database.savePlannerItem({ id: 'task', accountId, type: 'assignment', title: 'Report', courseCode: null,
    dueDate: '2026-09-26', dueTime: '17:00', priority: 'medium', status: 'planned', notes: '', link: null,
    submissionUrl: null, attachmentPaths: [], createdAt: '2026-09-23T00:00:00.000Z', updatedAt: '2026-09-23T00:00:00.000Z' });
  const credentials = new PaCredentials(database, new TestCredentialCipher());
  credentials.saveApiKey('test-key');
  const generate = vi.fn().mockResolvedValue({ answer: 'Academic summary.', needsEscalation: false,
    modelId: PA_MODEL_IDS.ordinary, sources: [] }) as typeof generatePaAnswer;
  const calendar = { ensureFreshEvents: vi.fn().mockResolvedValue(true) } as unknown as PaGoogleCalendarService;
  const judge = vi.fn().mockImplementation(async (_key: string, purpose: string) => ({
    kind: purpose === 'planning' ? 'planning' : 'catch_up', scope: 'academic', clarification: '',
    events: [
      { ref: 'e0', academic: 'unrelated', time: 'reminder' },
      { ref: 'e1', academic: 'related', time: 'busy' },
    ],
    changes: purpose === 'planning' ? [] : [
      { ref: 'c0', academic: 'unrelated' }, { ref: 'c1', academic: 'related' },
    ],
  })) as typeof judgePaCalendarContext;
  const pa = new PaService(database, credentials, generate, undefined, calendar, undefined, undefined, judge);
  return { database, pa, generate, judge, calendar };
}

describe('personal Calendar boundaries', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('keeps unrelated personal events and changes out of an academic catch-up prompt sent to the answer model', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-24T00:00:00.000Z'));
    const { database, pa, generate } = fixture();
    try {
      const result = await pa.sendMessage(accountId, null, 'Catch me up on what changed since I last checked.', 'planner');
      expect(result.ok).toBe(true);
      const context = vi.mocked(generate).mock.calls[0][3];
      expect(context.calendarEvents.map((event) => event.summary)).not.toContain('Cancel grab unlimited');
      expect(context.changes.map((change) => change.title)).not.toContain('Cancel grab unlimited');
      expect(context.calendarEvents.map((event) => event.summary)).toContain('Software security exam');
    } finally { database.close(); }
  });

  it('does not let a reminder block the first available study slot', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-24T00:00:00.000Z'));
    const { database, pa, generate } = fixture();
    try {
      const chat = database.createPaChat(accountId);
      const result = await pa.planStudy(accountId, chat.id, 'task', 60);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.data.slots[0]?.startsAt).toBe('2026-09-24T01:00:00.000Z');
      expect(vi.mocked(generate).mock.calls[0][3].calendarEvents.map((event) => event.summary))
        .not.toContain('Cancel grab unlimited');
    } finally { database.close(); }
  });

  it('includes personal events when a broad brief explicitly asks for them', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-24T00:00:00.000Z'));
    const { database, pa, generate, judge } = fixture();
    vi.mocked(judge).mockResolvedValueOnce({ kind: 'brief', scope: 'all', clarification: '',
      events: [{ ref: 'e0', academic: 'unrelated', time: 'reminder' },
        { ref: 'e1', academic: 'related', time: 'busy' }],
      changes: [{ ref: 'c0', academic: 'unrelated' }, { ref: 'c1', academic: 'related' }] });
    try {
      const result = await pa.sendMessage(accountId, null,
        'Brief me on everything happening in the next 7 days, including personal events.', 'planner');
      expect(result.ok).toBe(true);
      const context = vi.mocked(generate).mock.calls[0][3];
      expect(context.responseScope).toBe('all');
      expect(context.calendarEvents.map((event) => event.summary)).toContain('Cancel grab unlimited');
    } finally { database.close(); }
  });

  it('answers from Tendo only and labels a failed Calendar refresh', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-24T00:00:00.000Z'));
    const { database, pa, generate, calendar } = fixture();
    vi.mocked(calendar.ensureFreshEvents).mockResolvedValue(false);
    try {
      const result = await pa.sendMessage(accountId, null, 'Brief me on today.', 'planner');
      expect(result).toMatchObject({ ok: true, data: { messages: [
        { role: 'user' }, { role: 'assistant', text: expect.stringContaining('Google Calendar could not be checked') },
      ] } });
      const packet = vi.mocked(generate).mock.calls[0][3];
      expect(packet.calendarUnavailable).toBe(true);
      expect(packet.calendarEvents).toEqual([]);
      expect(packet.changes.some((change) => change.entityType === 'pa_calendar_event')).toBe(false);
    } finally { database.close(); }
  });

  it('asks only when an uncertain event blocks every useful slot, then remembers the answer', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-24T00:00:00.000Z'));
    const { database, pa, judge } = fixture();
    const task = database.getPlannerItem(accountId, 'task')!;
    database.savePlannerItem({ ...task, dueDate: '2026-09-24', dueTime: '10:00', updatedAt: '2026-09-24T00:00:00.000Z' });
    vi.mocked(judge).mockResolvedValueOnce({ kind: 'planning', scope: 'academic', clarification: '',
      events: [{ ref: 'e0', academic: 'unrelated', time: 'uncertain' }], changes: [] });
    try {
      const chat = database.createPaChat(accountId);
      const first = await pa.planStudy(accountId, chat.id, 'task', 60);
      expect(first).toMatchObject({ ok: true, data: { slots: [], clarification: {
        eventId: 'reminder', summary: 'Cancel grab unlimited',
      } } });
      if (!first.ok || !first.data.clarification) throw new Error('Expected Calendar question');
      expect(await pa.answerCalendarTime(accountId, first.data.clarification, 'reminder')).toMatchObject({ ok: true });
      const second = await pa.planStudy(accountId, chat.id, 'task', 60);
      expect(second).toMatchObject({ ok: true, data: { slots: [{ startsAt: '2026-09-24T01:00:00.000Z' }] } });
      expect(vi.mocked(judge)).toHaveBeenCalledTimes(1);
    } finally { database.close(); }
  });

  it('uses an alternative free slot without asking about an uncertain event', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-24T00:00:00.000Z'));
    const { database, pa, judge } = fixture();
    vi.mocked(judge).mockResolvedValueOnce({ kind: 'planning', scope: 'academic', clarification: '',
      events: [{ ref: 'e0', academic: 'unrelated', time: 'uncertain' },
        { ref: 'e1', academic: 'related', time: 'busy' }], changes: [] });
    try {
      const chat = database.createPaChat(accountId);
      const plan = await pa.planStudy(accountId, chat.id, 'task', 60);
      expect(plan.ok).toBe(true);
      if (plan.ok) {
        expect(plan.data.slots[0]?.startsAt).toBe('2026-09-24T02:30:00.000Z');
        expect(plan.data.clarification).toBeUndefined();
      }
    } finally { database.close(); }
  });

  it('filters scheduled briefs to academic Calendar events too', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-24T00:00:00.000Z'));
    const { database, pa, generate } = fixture();
    try {
      const result = await pa.generateScheduledBrief(accountId, '2026-09-24');
      expect(result.ok).toBe(true);
      const packet = vi.mocked(generate).mock.calls[0][3];
      expect(packet.responseScope).toBe('academic');
      expect(packet.calendarEvents.map((event) => event.summary)).toEqual(['Software security exam']);
      expect(packet.changes).toEqual([]);
    } finally { database.close(); }
  });

  it('forgets a time answer after the event time or meaning changes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-24T00:00:00.000Z'));
    const { database } = fixture();
    try {
      const original = database.listPaGoogleEvents(accountId, '2026-09-24T00:00:00Z', '2026-09-25T00:00:00Z')[0];
      database.savePaCalendarTimeDecision(accountId, original, 'reminder');
      expect(database.getPaCalendarTimeDecision(accountId, original)).toBe('reminder');
      const changed = { ...original, summary: 'Team meeting', updatedAt: '2026-09-24T01:00:00Z' };
      database.replacePaGoogleEvents(accountId, 'personal', [changed]);
      expect(database.getPaCalendarTimeDecision(accountId, changed)).toBeNull();
    } finally { database.close(); }
  });

  it('does not ask or call Gemini about a Google event explicitly marked as available', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-24T00:00:00.000Z'));
    const { database, pa, judge } = fixture();
    const reminder = database.listPaGoogleEvents(accountId, '2026-09-24T00:00:00Z', '2026-09-25T00:00:00Z')[0];
    database.replacePaGoogleEvents(accountId, 'personal', [{ ...reminder, transparency: 'transparent' }]);
    const task = database.getPlannerItem(accountId, 'task')!;
    database.savePlannerItem({ ...task, dueDate: '2026-09-24', dueTime: '10:00', updatedAt: '2026-09-24T00:00:00Z' });
    try {
      const chat = database.createPaChat(accountId);
      const result = await pa.planStudy(accountId, chat.id, 'task', 60);
      expect(result).toMatchObject({ ok: true, data: { slots: [{ startsAt: '2026-09-24T01:00:00.000Z' }] } });
      expect(judge).not.toHaveBeenCalled();
    } finally { database.close(); }
  });

  it('rejects an answer if the event changed after the question was shown', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-24T00:00:00.000Z'));
    const { database, pa } = fixture();
    try {
      const event = database.listPaGoogleEvents(accountId, '2026-09-24T00:00:00Z', '2026-09-25T00:00:00Z')[0];
      const question = { calendarId: event.calendarId, eventId: event.id, summary: event.summary,
        startsAt: event.startsAt, endsAt: event.endsAt };
      database.replacePaGoogleEvents(accountId, 'personal', [{ ...event, summary: 'Team meeting' }]);
      expect(await pa.answerCalendarTime(accountId, question, 'reminder'))
        .toMatchObject({ ok: false, code: 'VALIDATION' });
    } finally { database.close(); }
  });

  it('asks about brief scope only when Gemini cannot infer it', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-24T00:00:00.000Z'));
    const { database, pa, judge, generate } = fixture();
    vi.mocked(judge).mockResolvedValueOnce({ kind: 'brief', scope: 'ask',
      clarification: 'Should I include your personal Calendar, or just academic events?',
      events: [{ ref: 'e0', academic: 'unrelated', time: 'reminder' },
        { ref: 'e1', academic: 'related', time: 'busy' }],
      changes: [{ ref: 'c0', academic: 'unrelated' }, { ref: 'c1', academic: 'related' }] });
    try {
      const result = await pa.sendMessage(accountId, null, 'What is happening next week?', 'planner');
      expect(result).toMatchObject({ ok: true, data: { messages: [
        { role: 'user' }, { role: 'assistant', text: 'Should I include your personal Calendar, or just academic events?' },
      ] } });
      expect(generate).not.toHaveBeenCalled();
    } finally { database.close(); }
  });

  it('does not consume personal changes when an academic catch-up is read first', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-24T00:01:00.000Z'));
    const { database, pa, judge, generate } = fixture();
    try {
      await pa.sendMessage(accountId, null, 'Catch me up on what changed since I last checked.', 'planner');
      vi.mocked(judge).mockResolvedValueOnce({ kind: 'catch_up', scope: 'all', clarification: '',
        events: [{ ref: 'e0', academic: 'unrelated', time: 'reminder' },
          { ref: 'e1', academic: 'related', time: 'busy' }],
        changes: [{ ref: 'c0', academic: 'unrelated' }, { ref: 'c1', academic: 'related' }] });
      await pa.sendMessage(accountId, database.getSelectedPaChatId(accountId),
        'Catch me up again, including personal events.', 'planner');
      const broadContext = vi.mocked(generate).mock.calls[1][3];
      expect(broadContext.changes.map((change) => change.title)).toContain('Cancel grab unlimited');
    } finally { database.close(); }
  });
});
