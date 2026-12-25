// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseService } from '../src/main/persistence/database';
import { TestCredentialCipher } from '../src/main/persistence/credential-cipher';
import { PaCredentials } from '../src/main/services/pa-credentials';

describe('installation-local Tendo AI key', () => {
  let database: DatabaseService | null = null;
  afterEach(() => { database?.close(); database = null; });

  it('encrypts the key at rest and never exposes it through a status check', () => {
    database = new DatabaseService(':memory:');
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    expect(credentials.hasApiKey()).toBe(false);
    credentials.saveApiKey(' test-key-123 ');
    expect(credentials.hasApiKey()).toBe(true);
    expect(database.getPaEncryptedApiKey()).not.toBe('test-key-123');
    expect(credentials.getApiKey()).toBe('test-key-123');
    credentials.clearApiKey();
    expect(credentials.hasApiKey()).toBe(false);
    expect(credentials.getApiKey()).toBeNull();
  });

  it('rejects blank or malformed values and clears the key on factory reset', () => {
    database = new DatabaseService(':memory:');
    const credentials = new PaCredentials(database, new TestCredentialCipher());
    expect(() => credentials.saveApiKey(' ')).toThrow();
    expect(() => credentials.saveApiKey('bad key')).toThrow();
    credentials.saveApiKey('test-key-123');
    database.factoryReset();
    expect(credentials.hasApiKey()).toBe(false);
  });
});
