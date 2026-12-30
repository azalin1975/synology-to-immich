import { basename } from 'node:path';
import { AppError } from './app-error.js';

const ROOT = 'photo'; // Synology always gives the folder of the Shared Space this name

/**
 * Turns what the user typed into a path inside the folder of the Shared Space. Other
 * folders are refused, because only of these photos it is certain to whom they belong.
 */
export function sharedFolder(text) {
  const parts = text.trim().split('/').filter(Boolean);
  if (parts[0] !== ROOT || parts.some((part) => part === '.' || part === '..')) {
    throw new AppError('folder-not-shared', { folder: text });
  }
  return `/${parts.join('/')}`;
}

/**
 * The name of the Immich album for the photos directly in this folder, or null when they need none.
 * This is how the Immich CLI names albums with --album, so folders with the same name share an album.
 */
export const albumNameOf = (folder) => (folder === `/${ROOT}` ? null : basename(folder).normalize('NFC'));
