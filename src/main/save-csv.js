import { app, dialog } from 'electron';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const quote = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;

// The byte order mark makes spreadsheets read accents correctly
const toCsv = (rows) => '\uFEFF' + rows.map((row) => row.map(quote).join(';')).join('\r\n') + '\r\n';

/** Asks where to save the rows. Returns false when that is cancelled. */
export async function saveCsv(window, suggestedName, rows) {
  const { canceled, filePath } = await dialog.showSaveDialog(window, {
    defaultPath: join(app.getPath('documents'), suggestedName),
    filters: [{ name: 'CSV', extensions: ['csv'] }],
  });
  if (canceled) {
    return false;
  }
  await writeFile(filePath, toCsv(rows));
  return true;
}
