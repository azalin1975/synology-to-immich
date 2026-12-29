import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { AppError } from '../core/app-error.js';

const APP = 'synology-to-immich';
const VERSION = 1; // raise this when an older app cannot read the file anymore
const CIPHER = 'aes-256-gcm';
const TAG_LENGTH = 16;
// Makes guessing the password slow. This needs 128 MB, more than Node allows by default
const KEY_COST = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

const deriveKey = (password, salt) => promisify(scrypt)(password.normalize('NFC'), salt, 32, KEY_COST);

/** Makes an export file of { settings, albumLinks }. Everything in it is encrypted when there is a password. */
export async function createSettingsFile(content, password) {
  return {
    app: APP,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    ...password ? { encrypted: await encrypt(content, password) } : { content },
  };
}

/** Throws when this is not an export file that this version can read. */
export function checkSettingsFile(file) {
  if (file?.app !== APP || !Number.isInteger(file.version) || !(file.content || file.encrypted)) {
    throw new AppError('settings-file-invalid');
  }
  if (file.version > VERSION) {
    throw new AppError('settings-file-newer');
  }
}

/** Returns the { settings, albumLinks } that were given to createSettingsFile. */
export async function openSettingsFile(file, password) {
  checkSettingsFile(file);
  const content = file.encrypted ? await decrypt(file.encrypted, password ?? '') : file.content;
  if (!Array.isArray(content.settings?.people) || !content.albumLinks) {
    throw new AppError('settings-file-invalid');
  }
  return content;
}

async function encrypt(content, password) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv(CIPHER, await deriveKey(password, salt), iv, { authTagLength: TAG_LENGTH });
  const data = Buffer.concat([cipher.update(JSON.stringify(content), 'utf8'), cipher.final()]);
  const parts = { salt, iv, tag: cipher.getAuthTag(), data };
  return Object.fromEntries(Object.entries(parts).map(([name, bytes]) => [name, bytes.toString('base64')]));
}

async function decrypt(encrypted, password) {
  try {
    const [salt, iv, tag, data] = ['salt', 'iv', 'tag', 'data'].map((name) => Buffer.from(encrypted[name], 'base64'));
    const decipher = createDecipheriv(CIPHER, await deriveKey(password, salt), iv, { authTagLength: TAG_LENGTH });
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8'));
  } catch {
    // A wrong password and a damaged file cannot be told apart
    throw new AppError('settings-file-password');
  }
}
