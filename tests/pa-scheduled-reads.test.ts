// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import { PaService } from '../src/main/services/pa-service';
import { PaModelError, type generatePaAnswer } from '../src/main/services/pa-model-client';
import { PA_MODEL_IDS } from '../src/main/services/pa-model-routing';
import type { PaGoogleCalendarService } from '../src/main/services/pa-google-calendar';
import type { judgePaCalendarContext } from '../src/main/services/pa-calendar-judgment';

describe('Scheduled brief read completion', () => {
  let database: DatabaseService;
  afterEach(() => { database?.close(); vi.useRealTimers(); });
  function setup() {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-01T00:00:00Z'));
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null,
      email: null, campusCode: null, deviceId: 'test', deviceModel: 'Mac', encryptedPassword: '',
      encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.savePlannerItem({ id: 'report', accountId, type: 'assignment', title: 'Report',
      courseCode: null, dueDate: '2026-10-02', dueTime: '17:00', priority: 'medium', status: 'planned',
      notes: 'Check the rubric', link: null, submissionUrl: null, attachmentPaths: [],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('synthetic-key');
    const generate = vi.fn() as typeof generatePaAnswer;
    const calendar = { ensureFreshEvents: vi.fn().mockResolvedValue(true) } as unknown as PaGoogleCalendarService;
    const judge = vi.fn() as typeof judgePaCalendarContext;
    const pa = new PaService(database, credentials, generate, undefined, calendar, undefined, undefined, judge);
    return { accountId, generate, calendar, judge, pa };
  }
  const answer = (text: string) => ({ answer: text, needsEscalation: false,
    modelId: PA_MODEL_IDS.ordinary, sources: [] });

  it('follows a requested detail and saves only the final checked brief', async () => {
    const { accountId, generate, pa } = setup();
    vi.mocked(generate).mockResolvedValueOnce({ ...answer('Let me check'),
      readTool: { kind: 'planner_detail', id: 'report' } })
      .mockResolvedValueOnce(answer('Your report is due tomorrow; check the rubric.'));
    const result = await pa.generateScheduledBrief(accountId, '2026-10-01');
    expect(result).toMatchObject({ ok: true, data: { text: 'Your report is due tomorrow; check the rubric.' } });
    expect(vi.mocked(generate).mock.calls[1][3].toolResult).toMatchObject({ found: true,
      record: { notes: 'Check the rubric' } });
    expect(database.getPaBrief(accountId, '2026-10-01')?.text).not.toContain('Let me check');
    await pa.generateScheduledBrief(accountId, '2026-10-01');
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('does not persist a repeated read or a missing-record answer as a completed brief', async () => {
    const { accountId, generate, pa } = setup();
    vi.mocked(generate).mockResolvedValue({ ...answer('Checking'),
      readTool: { kind: 'planner_detail', id: 'report' } });
    expect(await pa.generateScheduledBrief(accountId, '2026-10-01')).toMatchObject({ ok: false });
    expect(database.getPaBrief(accountId, '2026-10-01')).toBeNull();
    vi.mocked(generate).mockReset().mockResolvedValueOnce({ ...answer('Checking'),
      readTool: { kind: 'planner_detail', id: 'missing' } }).mockResolvedValueOnce(answer('Nothing due.'));
    expect(await pa.generateScheduledBrief(accountId, '2026-10-01')).toMatchObject({ ok: false });
    expect(database.getPaBrief(accountId, '2026-10-01')).toBeNull();
  });

  it('keeps a useful Tendo brief with an explicit live Calendar failure, never stale events', async () => {
    const { accountId, generate, pa, calendar } = setup();
    vi.mocked(calendar.ensureFreshEvents).mockResolvedValue(false);
    vi.mocked(generate).mockResolvedValueOnce({ ...answer('Checking'),
      readTool: { kind: 'calendar_list', id: '' } }).mockResolvedValueOnce(answer('Report is due tomorrow.'));
    const result = await pa.generateScheduledBrief(accountId, '2026-10-01');
    expect(result).toMatchObject({ ok: true, data: { text: expect.stringContaining('Google Calendar could not be checked') } });
    expect(vi.mocked(generate).mock.calls[1][3]).toMatchObject({ calendarUnavailable: true, calendarEvents: [] });
  });

  it('still uses opt-in Gemma when Calendar classification has exhausted both Gemini models', async () => {
    const { accountId, generate, pa, judge } = setup();
    database.savePaGoogleConnection(accountId, 'client', 'encrypted', 'encrypted');
    database.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database.setPaSelectedCalendars(accountId, ['primary']);
    database.replacePaGoogleEvents(accountId, 'primary', [{ id: 'study', calendarId: 'primary',
      summary: 'Report revision', description: null, location: null, startsAt: '2026-10-01T17:00:00+08:00',
      endsAt: '2026-10-01T18:00:00+08:00', status: 'confirmed', etag: 'test',
      recurringEventId: null, updatedAt: new Date().toISOString() }]);
    database.setPaGemmaFallbackEnabled(true);
    vi.mocked(judge).mockRejectedValue(new PaModelError('daily_limit'));
    vi.mocked(generate).mockResolvedValue({ ...answer('Report revision today.'), modelId: PA_MODEL_IDS.fallback });
    expect(await pa.generateScheduledBrief(accountId, '2026-10-01'))
      .toMatchObject({ ok: true, data: { modelId: PA_MODEL_IDS.fallback } });
    expect(vi.mocked(generate).mock.calls[0][1]).toBe(PA_MODEL_IDS.fallback);
    expect(vi.mocked(generate).mock.calls[0][3].responseScope).toBe('academic');
  });
});
