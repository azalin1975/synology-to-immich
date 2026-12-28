import { safeStorage } from 'electron';

/**
 * Encrypts secrets with the keyring of the operating system.
 * On Linux without a keyring Electron would use a fixed key, which protects nothing.
 */
export function createVault() {
  const available = safeStorage.isEncryptionAvailable()
    && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text');
  return {
    available,
    encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
    decrypt: (text) => safeStorage.decryptString(Buffer.from(text, 'base64')),
  };
}
