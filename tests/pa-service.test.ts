// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';
import { PaService } from '../src/main/services/pa-service';
import { PaModelError, generatePaAnswer } from '../src/main/services/pa-model-client';
import { PA_MODEL_IDS } from '../src/main/services/pa-model-routing';
import type { PaCalendarActions } from '../src/main/services/pa-calendar-actions';
import type { PaGoogleCalendarService } from '../src/main/services/pa-google-calendar';
import type { generatePaCalendarIntent } from '../src/main/services/pa-action-intent';

describe('Tendo AI service boundary', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; });

  it('keeps chat operations inside the selected Profile', () => {
    database = new DatabaseService(':memory:');
    const first = '00000000-0000-4000-8000-000000000001';
    const second = '00000000-0000-4000-8000-000000000002';
    for (const [id, studentId] of [[first, '24FIRST'], [second, '24SECOND']]) {
      database.upsertAccount({ id, label: studentId, studentId, fullName: null, email: null, campusCode: null,
        deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
        sessionState: 'active', lastUsedAt: null });
    }
    const pa = new PaService(database, new PaCredentials(database, new TestCredentialCipher()));
    database.setSelectedAccount(first);
    const created = pa.createChat(first);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.data.selectedChatId).toBeNull();
    expect(created.data.chats).toHaveLength(0);
    const chatId = database.createPaChatWithFirstMessage(first, 'Synthetic first request').id;
    expect(pa.listChats(second).ok).toBe(false);
    database.setSelectedAccount(second);
    expect(pa.listChats(second)).toMatchObject({ ok: true, data: { chats: [], selectedChatId: null } });
    expect(pa.listMessages(second, chatId!)).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(pa.deleteChat(second, chatId!)).toMatchObject({ ok: false, code: 'VALIDATION' });
    database.setSelectedAccount(first);
    expect(pa.deleteChat(first, chatId!)).toMatchObject({ ok: true, data: { chats: [], selectedChatId: null } });
  });

  it('never returns the Gemini key through status', () => {
    database = new DatabaseService(':memory:');
    const pa = new PaService(database, new PaCredentials(database, new TestCredentialCipher()));
    expect(pa.saveApiKey('test-secret-key')).toMatchObject({ ok: true, data: { hasApiKey: true } });
    expect(JSON.stringify(pa.status())).not.toContain('test-secret-key');
    expect(pa.setGemmaFallback(true)).toMatchObject({ ok: true, data: { gemmaFallbackEnabled: true } });
    expect(pa.clearApiKey()).toMatchObject({ ok: true, data: { hasApiKey: false } });
  });

  it('keeps one chat while a complex answer escalates from Lite to Flash', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const generate = vi.fn().mockResolvedValueOnce({ answer: 'I need more planning.', needsEscalation: true, modelId: PA_MODEL_IDS.ordinary })
      .mockResolvedValueOnce({ answer: 'Try Tuesday afternoon.', needsEscalation: false, modelId: PA_MODEL_IDS.complex }) as typeof generatePaAnswer;
    const pa = new PaService(database, credentials, generate);

    const result = await pa.sendMessage(accountId, null, 'Find time around three commitments.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { modelId: PA_MODEL_IDS.complex, messages: [
      { role: 'user' }, { role: 'assistant', text: 'Try Tuesday afternoon.', modelId: PA_MODEL_IDS.complex },
    ] } });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(pa.listChats(accountId)).toMatchObject({ ok: true, data: { chats: [expect.objectContaining({ title: 'New chat' })] } });
  });

  it('uses opt-in Gemma only after daily exhaustion', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    database.setPaGemmaFallbackEnabled(true);
    const generate = vi.fn().mockRejectedValueOnce(new PaModelError('daily_limit'))
      .mockResolvedValueOnce({ answer: 'One deadline tomorrow.', needsEscalation: false, modelId: PA_MODEL_IDS.fallback }) as typeof generatePaAnswer;
    const pa = new PaService(database, credentials, generate);

    expect(await pa.sendMessage(accountId, null, 'What is due?', 'planner')).toMatchObject({
      ok: true, data: { modelId: PA_MODEL_IDS.fallback },
    });
    expect(vi.mocked(generate).mock.calls.map((call) => call[1])).toEqual([PA_MODEL_IDS.ordinary, PA_MODEL_IDS.fallback]);
  });

  it('shares an explicit remembered fact across chats and removes it with its source chat', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const generate = vi.fn() as unknown as typeof generatePaAnswer;
    const pa = new PaService(database, credentials, generate);
    const remembered = await pa.sendMessage(accountId, null, 'Remember that I study best in the afternoon.', 'planner');
    expect(remembered).toMatchObject({ ok: true, data: { modelId: 'Tendo local' } });
    expect(generate).not.toHaveBeenCalled();
    expect(database.listPaMemories(accountId)).toMatchObject([{ text: 'I study best in the afternoon.' }]);
    const sourceChatId = database.listPaChats(accountId)[0].id;
    pa.createChat(accountId);
    expect(database.listPaMemories(accountId)).toHaveLength(1);
    pa.deleteChat(accountId, sourceChatId);
    expect(database.listPaMemories(accountId)).toHaveLength(0);
  });

  it('offers bounded study slots before a Planner deadline without writing Calendar', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const tomorrow = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    database.savePlannerItem({ id: 'item-1', accountId, type: 'assignment', title: 'Research report', courseCode: null,
      dueDate: tomorrow, dueTime: '23:00', priority: 'medium', status: 'planned', notes: '', link: null,
      submissionUrl: null, attachmentPaths: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const generate = vi.fn().mockResolvedValue({ answer: 'These options avoid known commitments.', needsEscalation: false,
      modelId: PA_MODEL_IDS.ordinary, sources: [] }) as typeof generatePaAnswer;
    const pa = new PaService(database, credentials, generate);
    const chatId = database.createPaChat(accountId).id;
    const plan = await pa.planStudy(accountId, chatId, 'item-1', 60);
    expect(plan).toMatchObject({ ok: true, data: { title: 'Research report', explanation: 'These options avoid known commitments.' } });
    if (plan.ok) expect(plan.data.slots.length).toBeGreaterThan(0);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('turns an explicit Calendar chat request into a proposal, not a Google write', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.savePaGoogleConnection(accountId, 'client', 'encrypted-client', 'encrypted-token');
    database.savePaGoogleCalendars(accountId, [{ id: 'primary', name: 'Personal', accessRole: 'owner' }]);
    database.setPaSelectedCalendars(accountId, ['primary']);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const generate = vi.fn() as unknown as typeof generatePaAnswer;
    const parseAction = vi.fn().mockResolvedValue({ kind: 'create', calendarId: 'primary', eventId: '', title: 'Study',
      startsAt: '2026-09-26T10:00:00+08:00', endsAt: '2026-09-26T11:00:00+08:00', clarification: '',
      needsEscalation: false, modelId: PA_MODEL_IDS.ordinary }) as typeof generatePaCalendarIntent;
    const actions = { propose: vi.fn().mockResolvedValue({ ok: true, data: { id: 'proposal-1' } }) } as unknown as PaCalendarActions;
    const calendar = { ensureFreshEvents: vi.fn().mockResolvedValue(true) } as unknown as PaGoogleCalendarService;
    const pa = new PaService(database, credentials, generate, undefined, calendar, actions, parseAction);
    const result = await pa.sendMessage(accountId, null, 'Create a Calendar event for study on Saturday.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { calendarProposalId: 'proposal-1' } });
    expect(actions.propose).toHaveBeenCalledTimes(1);
    expect(generate).not.toHaveBeenCalled();
  });

  it('refuses a second message while the selected Profile is still answering', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    let finish!: (value: unknown) => void;
    const generate = vi.fn().mockImplementation(() => new Promise((resolve) => { finish = resolve; })) as typeof generatePaAnswer;
    const pa = new PaService(database, credentials, generate);
    const first = pa.sendMessage(accountId, null, 'What is due?', 'planner');
    expect(await pa.sendMessage(accountId, null, 'And tomorrow?', 'planner'))
      .toMatchObject({ ok: false, code: 'VALIDATION' });
    finish({ answer: 'One report.', needsEscalation: false, modelId: PA_MODEL_IDS.ordinary, sources: [] });
    expect(await first).toMatchObject({ ok: true });
    expect(database.listPaChats(accountId)).toHaveLength(1);
    expect(database.listPaMessages(accountId, database.listPaChats(accountId)[0].id)
      .filter((message) => message.role === 'user')).toHaveLength(1);
  });

  it('stops a read-only answer without saving a partial assistant reply', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const generate = vi.fn().mockImplementation((_key, _model, _question, _context, _request, _delta, signal: AbortSignal) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new PaModelError('stream_interrupted'))))) as typeof generatePaAnswer;
    const pa = new PaService(database, credentials, generate);
    const pending = pa.sendMessage(accountId, null, 'Brief me on today.', 'planner');
    await vi.waitFor(() => expect(generate).toHaveBeenCalledOnce());
    expect(pa.stopMessage(accountId)).toMatchObject({ ok: true });
    expect(await pending).toMatchObject({ ok: false, message: expect.stringContaining('stopped this request') });
    const chat = database.listPaChats(accountId)[0];
    expect(database.listPaMessages(accountId, chat.id).map((message) => message.role)).toEqual(['user']);
  });

  it('permits one Profile-scoped Planner read tool before answering', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.savePlannerItem({ id: 'item-1', accountId, type: 'assignment', title: 'Research report', courseCode: null,
      dueDate: '2099-09-25', dueTime: '23:00', priority: 'medium', status: 'planned', notes: 'Read chapter seven',
      link: null, submissionUrl: null, attachmentPaths: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const generate = vi.fn().mockResolvedValueOnce({ answer: '', needsEscalation: false, modelId: PA_MODEL_IDS.ordinary,
      sources: [], readTool: { kind: 'planner_detail', id: 'item-1' } }).mockResolvedValueOnce({ answer: 'You noted chapter seven.',
      needsEscalation: false, modelId: PA_MODEL_IDS.ordinary,
      sources: [{ kind: 'planner', id: 'item-1', label: 'Research report' }] }) as typeof generatePaAnswer;
    const pa = new PaService(database, credentials, generate);
    const result = await pa.sendMessage(accountId, null, 'What did I note for Research report?', 'planner');
    expect(result).toMatchObject({ ok: true, data: { messages: [
      { role: 'user' }, { role: 'assistant', text: 'You noted chapter seven.', sources: [{ id: 'item-1' }] },
    ] } });
    expect(vi.mocked(generate).mock.calls[1][3].toolResult).toMatchObject({ found: true, record: { notes: 'Read chapter seven' } });
  });

  it('lets Gemini request current Calendar data only when a read-only prompt needs it', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null,
      email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac',
      encryptedPassword: 'encrypted', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.savePaGoogleConnection(accountId, 'client', 'encrypted-client', 'encrypted-token');
    database.savePaGoogleCalendars(accountId, [{ id: 'personal', name: 'Personal', accessRole: 'owner' }]);
    database.setPaSelectedCalendars(accountId, ['personal']);
    database.replacePaGoogleEvents(accountId, 'personal', [{ id: 'event-1', calendarId: 'personal',
      summary: 'Study group', description: null, location: null,
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
      endsAt: new Date(Date.now() + 90_000_000).toISOString(), etag: 'v1',
      status: 'confirmed', recurringEventId: null, updatedAt: new Date().toISOString() }]);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const calendar = { ensureFreshEvents: vi.fn().mockResolvedValue(true) } as unknown as PaGoogleCalendarService;
    const generate = vi.fn() as typeof generatePaAnswer;
    vi.mocked(generate).mockResolvedValueOnce({ answer: 'Hello.', needsEscalation: false,
      modelId: PA_MODEL_IDS.ordinary, sources: [] })
      .mockResolvedValueOnce({ answer: '', needsEscalation: false, modelId: PA_MODEL_IDS.ordinary,
        sources: [], readTool: { kind: 'calendar_list', id: '' } })
      .mockResolvedValueOnce({ answer: 'You have a study group.', needsEscalation: false,
        modelId: PA_MODEL_IDS.ordinary, sources: [{ kind: 'calendar', id: 'event-1', label: 'Study group' }] });
    const pa = new PaService(database, credentials, generate, undefined, calendar);
    expect(await pa.sendMessage(accountId, null, 'Hi', 'planner')).toMatchObject({ ok: true });
    expect(calendar.ensureFreshEvents).not.toHaveBeenCalled();
    expect(vi.mocked(generate).mock.calls[0][3].calendarEvents).toEqual([]);
    const chatId = database.listPaChats(accountId)[0].id;
    const result = await pa.sendMessage(accountId, chatId, 'Tell me about my personal commitments.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { messages: expect.arrayContaining([
      expect.objectContaining({ role: 'assistant', text: 'You have a study group.' }),
    ]) } });
    expect(calendar.ensureFreshEvents).toHaveBeenCalledWith(accountId, 0);
    expect(vi.mocked(generate).mock.calls[1][3].calendarEvents).toEqual([]);
    expect(vi.mocked(generate).mock.calls[2][3].toolResult).toMatchObject({
      found: true, record: { items: expect.arrayContaining([expect.objectContaining({ id: 'event-1' })]) },
    });
  });

  it('allows Gemini to inspect a list and then request exact details in the same turn', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.savePlannerItem({ id: 'item-1', accountId, type: 'assignment', title: 'Research report', courseCode: null,
      dueDate: '2099-09-25', dueTime: '23:00', priority: 'medium', status: 'planned', notes: 'Read chapter seven',
      link: null, submissionUrl: null, attachmentPaths: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const generate = vi.fn().mockResolvedValueOnce({ answer: 'Checking the list.', needsEscalation: false,
      modelId: PA_MODEL_IDS.ordinary, sources: [], readTool: { kind: 'planner_list', id: '', query: 'Research' } })
      .mockResolvedValueOnce({ answer: 'Checking the item.', needsEscalation: false,
        modelId: PA_MODEL_IDS.ordinary, sources: [], readTool: { kind: 'planner_detail', id: 'item-1' } })
      .mockResolvedValueOnce({ answer: 'Your note says to read chapter seven.', needsEscalation: false,
        modelId: PA_MODEL_IDS.ordinary, sources: [{ kind: 'planner', id: 'item-1', label: 'Research report' }] }) as typeof generatePaAnswer;
    const pa = new PaService(database, credentials, generate);
    const result = await pa.sendMessage(accountId, null, 'What did I note for Research report?', 'planner');
    expect(result).toMatchObject({ ok: true, data: { messages: [
      { role: 'user' }, { role: 'assistant', text: 'Your note says to read chapter seven.' },
    ] } });
    expect(generate).toHaveBeenCalledTimes(3);
    expect(vi.mocked(generate).mock.calls[2][3].toolResults).toHaveLength(2);
    expect(vi.mocked(generate).mock.calls[2][3].toolResults?.[0].record).toMatchObject({ total: 1, hasMore: false });
  });

  it('does not save a read-only answer built from an unfinished first page', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null,
      email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac',
      encryptedPassword: 'encrypted', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    for (let index = 0; index < 20; index += 1) database.savePlannerItem({ id: `task-${index}`,
      accountId, type: 'assignment', title: `Task ${index}`, courseCode: null,
      dueDate: '2099-10-01', dueTime: '17:00', priority: 'medium', status: 'planned',
      notes: '', link: null, submissionUrl: null, attachmentPaths: [],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const generate = vi.fn().mockResolvedValueOnce({ answer: '', needsEscalation: false,
      modelId: PA_MODEL_IDS.ordinary, sources: [], readTool: { kind: 'planner_list', id: '' } })
      .mockResolvedValueOnce({ answer: 'Here are all your tasks.', needsEscalation: false,
        modelId: PA_MODEL_IDS.ordinary, sources: [] }) as typeof generatePaAnswer;
    const result = await new PaService(database, credentials, generate)
      .sendMessage(accountId, null, 'List every task.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { messages: [
      { role: 'user' }, { role: 'assistant', text: expect.stringContaining('could not check every matching record') },
    ] } });
  });

  it('keeps a Tendo-only answer when a requested Calendar read cannot refresh', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null,
      email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac',
      encryptedPassword: 'encrypted', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.savePaGoogleConnection(accountId, 'client', 'encrypted-client', 'encrypted-token');
    database.savePaGoogleCalendars(accountId, [{ id: 'personal', name: 'Personal', accessRole: 'owner' }]);
    database.setPaSelectedCalendars(accountId, ['personal']);
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const calendar = { ensureFreshEvents: vi.fn().mockResolvedValue(false) } as unknown as PaGoogleCalendarService;
    const generate = vi.fn().mockResolvedValueOnce({ answer: '', needsEscalation: false,
      modelId: PA_MODEL_IDS.ordinary, sources: [], readTool: { kind: 'calendar_list', id: '' } })
      .mockResolvedValueOnce({ answer: 'Your Tendo Planner has a report due.', needsEscalation: false,
        modelId: PA_MODEL_IDS.ordinary, sources: [] }) as typeof generatePaAnswer;
    const result = await new PaService(database, credentials, generate, undefined, calendar)
      .sendMessage(accountId, null, 'What should I work on?', 'planner');
    expect(result).toMatchObject({ ok: true, data: { messages: [
      { role: 'user' }, { role: 'assistant', text: expect.stringContaining('Your Tendo Planner has a report due.') },
    ] } });
    if (result.ok) expect(result.data.messages.at(-1)?.text).toContain('Google Calendar could not be checked');
  });

  it('requires full record reads before accepting a 15-day brief', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null,
      email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac',
      encryptedPassword: 'encrypted', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    const dueDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuala_Lumpur',
      year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(Date.now() + 15 * 86_400_000));
    for (let index = 0; index < 9; index += 1) database.savePlannerItem({ id: `task-${index}`,
      accountId, type: 'assignment', title: `Assignment ${index}`, courseCode: null,
      dueDate, dueTime: '17:00', priority: 'medium', status: 'planned', notes: '',
      link: null, submissionUrl: null, attachmentPaths: [], createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString() });
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 16 * 86_400_000).toISOString();
    const generate = vi.fn().mockResolvedValueOnce({ answer: 'This is a complete 15-day brief.',
      needsEscalation: false, modelId: PA_MODEL_IDS.ordinary, sources: [] }) as typeof generatePaAnswer;
    const pa = new PaService(database, credentials, generate);
    const incomplete = await pa.sendMessage(accountId, null, 'Brief me on the next 15 days.', 'planner');
    expect(incomplete).toMatchObject({ ok: true, data: { messages: [
      { role: 'user' }, { role: 'assistant', text: expect.stringContaining('could not check the whole 15-day window') },
    ] } });
    if (!incomplete.ok) return;
    vi.mocked(generate).mockResolvedValueOnce({ answer: '', needsEscalation: false,
      modelId: PA_MODEL_IDS.ordinary, sources: [], readTool: { kind: 'planner_list', id: '', from, to } })
      .mockResolvedValueOnce({ answer: '', needsEscalation: false,
        modelId: PA_MODEL_IDS.ordinary, sources: [], readTool: { kind: 'exam_list', id: '', from, to } })
      .mockResolvedValueOnce({ answer: '', needsEscalation: false,
        modelId: PA_MODEL_IDS.ordinary, sources: [], readTool: { kind: 'class_list', id: '', from, to } })
      .mockResolvedValueOnce({ answer: 'There are no scheduled academic items in the next 15 days.',
        needsEscalation: false, modelId: PA_MODEL_IDS.ordinary, sources: [] });
    const complete = await pa.sendMessage(accountId, incomplete.data.chatId,
      'Brief me on the next 15 days.', 'planner');
    expect(complete).toMatchObject({ ok: true });
    if (complete.ok) expect(complete.data.messages.at(-1)?.text)
      .toBe('There are no scheduled academic items in the next 15 days.');
    expect(vi.mocked(generate).mock.calls.at(-1)?.[3].toolResults).toHaveLength(3);
  });

  it('does not mark a catch-up read when more changes exist than its bounded context', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null,
      email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac',
      encryptedPassword: 'encrypted', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    for (let index = 0; index < 41; index += 1) database.connection.prepare(`INSERT INTO pa_activity
      (id, account_id, entity_type, entity_id, title, kind, observed_at)
      VALUES (?, ?, 'planner_item', ?, ?, 'updated', ?)`)
      .run(`activity-${index}`, accountId, `task-${index}`, `Task ${index}`,
        new Date(Date.now() - (index + 1) * 1_000).toISOString());
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const generate = vi.fn().mockResolvedValue({ answer: 'Everything changed.',
      needsEscalation: false, modelId: PA_MODEL_IDS.ordinary, sources: [] }) as typeof generatePaAnswer;
    const result = await new PaService(database, credentials, generate)
      .sendMessage(accountId, null, 'Catch me up on what changed since I last checked.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { messages: [
      { role: 'user' }, { role: 'assistant', text: expect.stringContaining('could not check all 41 changes') },
    ] } });
    expect(generate).toHaveBeenCalledOnce();
    expect(database.getPaCatchupPosition(accountId)).toBeNull();
  });

  it('pages through an oversized catch-up before moving its shared read position', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null,
      email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac',
      encryptedPassword: 'encrypted', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    for (let index = 0; index < 41; index += 1) database.connection.prepare(`INSERT INTO pa_activity
      (id, account_id, entity_type, entity_id, title, kind, observed_at)
      VALUES (?, ?, 'planner_item', ?, ?, 'updated', ?)`)
      .run(`activity-${index}`, accountId, `task-${index}`, `Task ${index}`,
        new Date(Date.now() - (index + 1) * 1_000).toISOString());
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    let page = 0;
    const generate = vi.fn().mockImplementation(async (_key, _model, _question, context) => {
      if (page < 3) return { answer: '', needsEscalation: false, modelId: PA_MODEL_IDS.ordinary,
        sources: [], readTool: { kind: 'activity_list', id: '', page: page++,
          scope: 'academic', to: context.catchupOverflow?.cutoffAt } };
      return { answer: 'All 41 changes are covered.', needsEscalation: false,
        modelId: PA_MODEL_IDS.ordinary, sources: [] };
    }) as typeof generatePaAnswer;
    const result = await new PaService(database, credentials, generate)
      .sendMessage(accountId, null, 'Catch me up on what changed since I last checked.', 'planner');
    expect(result).toMatchObject({ ok: true, data: { messages: [
      { role: 'user' }, { role: 'assistant', text: 'All 41 changes are covered.' },
    ] } });
    expect(database.getPaCatchupPosition(accountId)).not.toBeNull();
    expect(vi.mocked(generate).mock.calls.at(-1)?.[3].toolResults).toHaveLength(3);
  });

  it('advances a full catch-up only to its pre-answer snapshot', async () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null,
      email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac',
      encryptedPassword: 'encrypted', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    database.setSelectedAccount(accountId);
    database.connection.prepare(`INSERT INTO pa_activity
      (id, account_id, entity_type, entity_id, title, kind, observed_at)
      VALUES ('old-change', ?, 'planner_item', 'task-1', 'Task 1', 'updated', ?)`)
      .run(accountId, new Date(Date.now() - 60_000).toISOString());
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    credentials.saveApiKey('test-key');
    const later = new Date(Date.now() + 2_000).toISOString();
    const generate = vi.fn().mockImplementation(async () => {
      database!.connection.prepare(`INSERT INTO pa_activity
        (id, account_id, entity_type, entity_id, title, kind, observed_at)
        VALUES ('later-change', ?, 'planner_item', 'task-2', 'Task 2', 'updated', ?)`)
        .run(accountId, later);
      return { answer: 'Task 1 changed.', needsEscalation: false,
        modelId: PA_MODEL_IDS.ordinary, sources: [] };
    }) as typeof generatePaAnswer;
    const result = await new PaService(database, credentials, generate)
      .sendMessage(accountId, null, 'Catch me up on what changed since I last checked.', 'planner');
    expect(result).toMatchObject({ ok: true });
    const position = database.getPaCatchupPosition(accountId);
    expect(position).not.toBeNull();
    expect(position! < later).toBe(true);
    expect(database.listPaActivity(accountId, position, 10).map((item) => item.id))
      .toContain('later-change');
  });
});
