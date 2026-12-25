import type { CredentialCipher } from '../persistence/credential-cipher';
import type { DatabaseService } from '../persistence/database';

export class PaCredentials {
  constructor(private readonly database: DatabaseService, private readonly cipher: CredentialCipher) {}

  hasApiKey(): boolean {
    return this.database.getPaEncryptedApiKey() !== null;
  }

  saveApiKey(value: string): void {
    const key = value.trim();
    if (!key || key.length > 512 || /\s/.test(key)) throw new Error('Enter a valid Gemini API key.');
    this.database.setPaEncryptedApiKey(this.cipher.encrypt(key));
  }

  getApiKey(): string | null {
    const encrypted = this.database.getPaEncryptedApiKey();
    return encrypted === null ? null : this.cipher.decrypt(encrypted);
  }

  clearApiKey(): void {
    this.database.setPaEncryptedApiKey(null);
  }
}
