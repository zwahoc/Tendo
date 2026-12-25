import { safeStorage } from 'electron';

export interface CredentialCipher {
  encrypt(value: string): string;
  decrypt(value: string): string;
}

export class ElectronCredentialCipher implements CredentialCipher {
  encrypt(value: string): string {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('Secure local credential storage is unavailable on this device.');
    }
    return safeStorage.encryptString(value).toString('base64');
  }

  decrypt(value: string): string {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('Secure local credential storage is unavailable on this device.');
    }
    return safeStorage.decryptString(Buffer.from(value, 'base64'));
  }
}

export class TestCredentialCipher implements CredentialCipher {
  encrypt(value: string): string {
    return `test:${Buffer.from(value).toString('base64')}`;
  }

  decrypt(value: string): string {
    return Buffer.from(value.replace(/^test:/, ''), 'base64').toString('utf8');
  }
}
