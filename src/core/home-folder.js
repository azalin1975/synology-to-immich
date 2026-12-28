import { AppError } from './app-error.js';

/**
 * Turns what the user typed into a path inside the home folder of the Synology user.
 * Other folders are refused, because it is not certain whose photos those are.
 */
export function homeFolder(text) {
  const parts = text.trim().split('/').filter(Boolean);
  if (parts[0] !== 'home' || parts.some((part) => part === '.' || part === '..')) {
    throw new AppError('folder-not-home', { folder: text });
  }
  return `/${parts.join('/')}`;
}
