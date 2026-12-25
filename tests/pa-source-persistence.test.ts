// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';

describe('Tendo AI cited sources', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; });

  it('preserves all validated citations with the answer', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    const chat = database.createPaChat(accountId);
    const sources = Array.from({ length: 12 }, (_, index) => ({ kind: 'planner' as const,
      id: `planner-${index}`, label: `Assignment ${index}` }));
    database.addPaMessage(accountId, chat.id, 'assistant', 'Twelve assignments.', 'gemini-3.5-flash-lite', sources);
    expect(database.listPaMessages(accountId, chat.id)[0]?.sources).toEqual(sources);
  });
});
