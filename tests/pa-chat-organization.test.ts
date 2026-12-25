// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { PaService } from '../src/main/services/pa-service';
import { PaCredentials } from '../src/main/services/pa-credentials';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import type { generatePaAnswer } from '../src/main/services/pa-model-client';

describe('Local chat organization', () => {
  let db: DatabaseService;
  afterEach(() => db?.close());
  function setup() {
    db = new DatabaseService(':memory:');
    const id = '00000000-0000-4000-8000-000000000001';
    const other = '00000000-0000-4000-8000-000000000002';
    for (const accountId of [id, other]) db.upsertAccount({ id: accountId, label: 'Synthetic', studentId: accountId, fullName: null,
      email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: '', encryptedToken: null, sessionState: 'active', lastUsedAt: null });
    db.setSelectedAccount(id);
    const credentials = new PaCredentials(db, new TestCredentialCipher()); credentials.saveApiKey('synthetic');
    const generate = vi.fn().mockResolvedValue({ answer: 'Checked records.', needsEscalation: false, modelId: 'gemini-3.5-flash-lite', sources: [] }) as typeof generatePaAnswer;
    const naming = vi.fn().mockResolvedValue('Academic planning');
    const pa = new PaService(db, credentials, generate);
    Object.defineProperty(pa, 'nameChat', { value: naming });
    const changed = vi.fn(); pa.onChatChange(changed);
    return { id, other, pa, generate, naming, changed };
  }

  it('does not save blank drafts, then creates a new chat even when other chats exist', async () => {
    const { id, pa, naming } = setup();
    const existing = db.createPaChatWithFirstMessage(id, 'Old request');
    for (let i = 0; i < 3; i++) expect(pa.createChat(id)).toMatchObject({ ok: true, data: { selectedChatId: null } });
    expect(db.listPaChats(id)).toHaveLength(1); expect(naming).not.toHaveBeenCalled();
    const result = await pa.sendMessage(id, null, 'Brief me on today.', 'planner');
    expect(result.ok).toBe(true);
    expect(db.listPaChats(id)).toHaveLength(2);
    expect(db.getSelectedPaChatId(id)).not.toBe(existing.id);
    const chatId = db.getSelectedPaChatId(id)!;
    expect(db.listPaMessages(id, chatId).filter((message) => message.role === 'user')).toHaveLength(1);
    expect(naming).toHaveBeenCalledWith('synthetic', [{ request: 'Brief me on today.', replies: [] }]);
  });

  it('keeps a failed first request retryable and never repeats automatic naming', async () => {
    const { id, pa, generate, naming } = setup();
    naming.mockRejectedValue(new Error('quota'));
    vi.mocked(generate).mockRejectedValueOnce(new Error('failure'));
    expect(await pa.sendMessage(id, null, 'Read my Planner.', 'planner')).toMatchObject({ ok: false });
    const chatId = db.getSelectedPaChatId(id)!;
    expect(await pa.sendMessage(id, chatId, 'Read my Planner.', 'planner', { retryLast: true })).toMatchObject({ ok: true });
    expect(db.listPaChats(id)).toHaveLength(1);
    expect(db.listPaMessages(id, chatId).filter((message) => message.role === 'user')).toHaveLength(1);
    expect(naming).toHaveBeenCalledOnce();
  });

  it('does not create a draft row for invalid input or invalid remembered credentials', async () => {
    const { id, pa, naming } = setup();
    expect(await pa.sendMessage(id, null, ' ', 'planner')).toMatchObject({ ok: false });
    expect(await pa.sendMessage(id, null, 'Remember my api key is synthetic.', 'planner')).toMatchObject({ ok: false });
    expect(db.listPaChats(id)).toHaveLength(0); expect(naming).not.toHaveBeenCalled();
  });

  it('updates titles in the background without waiting for the title or overwriting a manual title', async () => {
    const { id, pa, naming, changed } = setup();
    let finish!: (title: string) => void;
    naming.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    expect(await pa.sendMessage(id, null, 'What is due?', 'planner')).toMatchObject({ ok: true });
    const chat = db.listPaChats(id)[0];
    expect(chat.title).toBe('New chat');
    expect(pa.renameChat(id, chat.id, 'My own name', chat.titleRevision!)).toMatchObject({ ok: true });
    finish('Generated name'); await Promise.resolve();
    expect(db.getPaChat(id, chat.id)?.title).toBe('My own name');
    expect(changed).toHaveBeenCalled();
  });

  it('ignores a title result after the chat is deleted or the Profile switches', async () => {
    const { id, other, pa, naming } = setup();
    let finish!: (title: string) => void;
    naming.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const result = await pa.sendMessage(id, null, 'Plan revision', 'planner');
    if (!result.ok) throw new Error('fixture');
    pa.deleteChat(id, result.data.chatId); finish('Deleted topic'); await Promise.resolve();
    expect(db.listPaChats(id)).toHaveLength(0);
    await pa.sendMessage(id, null, 'Plan something else', 'planner');
    db.setSelectedAccount(other); pa.selectedProfileChanged();
    db.setSelectedAccount(id); pa.selectedProfileChanged();
    finish('Other topic'); await Promise.resolve();
    expect(db.listPaChats(id)[0].title).toBe('New chat');
    expect(db.listPaChats(other)).toHaveLength(0);
  });

  it('offers a name from ten exchanges without saving it, and scopes suggestions to the Profile', async () => {
    const { id, other, pa, naming } = setup();
    const chat = db.createPaChatWithFirstMessage(id, 'Request 0');
    for (let i = 1; i <= 12; i++) { db.addPaMessage(id, chat.id, 'user', `Request ${i}`); db.addPaMessage(id, chat.id, 'assistant', `Reply ${i}`); }
    expect(await pa.suggestChatTitle(id, chat.id)).toMatchObject({ ok: true, data: { title: 'Academic planning' } });
    const exchanges = naming.mock.calls[0][1];
    expect(exchanges).toHaveLength(10); expect(exchanges[0].request).toBe('Request 3');
    expect(db.getPaChat(id, chat.id)?.title).toBe('New chat');
    db.setSelectedAccount(other);
    expect(await pa.suggestChatTitle(id, chat.id)).toMatchObject({ ok: false });
    expect(await pa.suggestChatTitle(other, chat.id)).toMatchObject({ ok: false });
    expect(naming).toHaveBeenCalledOnce();
  });

  it('returns only the latest user prompt preview and leaves recency unchanged by rename', () => {
    const { id, pa } = setup();
    const chat = db.createPaChatWithFirstMessage(id, 'First prompt');
    db.addPaMessage(id, chat.id, 'user', 'Newest\n  user request'); db.addPaMessage(id, chat.id, 'assistant', 'Not the preview');
    const before = db.getPaChat(id, chat.id)!;
    expect(before.latestUserPrompt).toBe('Newest user request');
    expect(pa.renameChat(id, chat.id, 'Renamed', before.titleRevision!)).toMatchObject({ ok: true });
    expect(db.getPaChat(id, chat.id)?.updatedAt).toBe(before.updatedAt);
    expect(pa.renameChat(id, chat.id, 'Stale name', before.titleRevision!)).toMatchObject({ ok: false });
  });

  it('renames only this assistant and preserves current notification preferences, with no Gemini call', () => {
    const { id, other, pa, naming } = setup();
    db.savePaPreferences(id, { assistantName: 'Tendo AI', dailyBriefEnabled: true, dailyBriefTime: '09:00',
      importantChangesEnabled: true, timeZone: 'Asia/Kuala_Lumpur', updatedAt: new Date().toISOString() });
    expect(pa.renameAssistant(id, 'Friday')).toMatchObject({ ok: true, data: { assistantName: 'Friday', dailyBriefEnabled: true,
      dailyBriefTime: '09:00', importantChangesEnabled: true } });
    expect(db.getPaPreferences(other).assistantName).toBe('Tendo AI');
    expect(pa.renameAssistant(id, ' ')).toMatchObject({ ok: false }); expect(naming).not.toHaveBeenCalled();
  });
});
