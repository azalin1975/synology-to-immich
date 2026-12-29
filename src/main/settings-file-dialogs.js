import { app, dialog } from 'electron';
import { basename, join } from 'node:path';
import { AppError } from '../core/app-error.js';
import { readJson, writeJson } from './json-file.js';
import { checkSettingsFile } from './settings-file.js';

const FILTERS = [{ name: 'Instellingen van Synology to Immich', extensions: ['json'] }];

/** Asks where to save the export file. Returns false when that is cancelled. */
export async function saveSettingsFile(window, file) {
  const { canceled, filePath } = await dialog.showSaveDialog(window, {
    defaultPath: join(app.getPath('documents'), `synology-to-immich-instellingen-${file.exportedAt.slice(0, 10)}.json`),
    filters: FILTERS,
  });
  if (canceled) {
    return false;
  }
  await writeJson(filePath, file);
  return true;
}

/** Asks for an export file. Returns its { name, file }, or null when that is cancelled. */
export async function chooseSettingsFile(window) {
  const { canceled, filePaths: [path] } = await dialog.showOpenDialog(window, {
    defaultPath: app.getPath('documents'),
    filters: FILTERS,
    properties: ['openFile'],
  });
  if (canceled) {
    return null;
  }
  const file = await readSettingsFile(path);
  return { name: basename(path), file };
}

async function readSettingsFile(path) {
  let file;
  try {
    file = await readJson(path, null);
  } catch (error) {
    throw error instanceof SyntaxError ? new AppError('settings-file-invalid') : error;
  }
  checkSettingsFile(file);
  return file;
}
