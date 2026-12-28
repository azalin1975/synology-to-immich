import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from 'electron';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AlbumLinks } from './album-links.js';
import { Service } from './service.js';
import { Settings } from './settings.js';

const PAGE = join(import.meta.dirname, '../renderer/index.html');

const REPOSITORY = 'https://github.com/azalin1975/synology-to-immich';
const LINKS = { source: REPOSITORY, releases: `${REPOSITORY}/releases` };

let window = null;
let service = null;

const handlers = {
  getSettings: () => service.getSettings(),
  saveServers: (servers) => service.saveServers(servers),
  saveSharedSpacePerson: (id) => service.saveSharedSpacePerson(id),
  savePerson: (person) => service.savePerson(person),
  removePerson: (id) => service.removePerson(id),
  checkPerson: (id, otp) => service.checkPerson(id, otp),
  fetchAlbums: (id, otp) => service.fetchAlbums(id, otp),
  copyAlbums: (request) => service.copyAlbums(request, (event) => window?.webContents.send('progress', event)),
  cancel: () => service.cancel(),
  saveCsv,
  getAbout: () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    dataFolder: app.getPath('userData'),
  }),
  // Only known links, so the interface can never open something else
  openLink: (name) => Object.hasOwn(LINKS, name) && shell.openExternal(LINKS[name]),
};

async function saveCsv(suggestedName, rows) {
  const { canceled, filePath } = await dialog.showSaveDialog(window, {
    defaultPath: join(app.getPath('documents'), suggestedName),
    filters: [{ name: 'CSV', extensions: ['csv'] }],
  });
  if (canceled) {
    return false;
  }
  const quote = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  // The byte order mark makes spreadsheets read accents correctly
  await writeFile(filePath, '\uFEFF' + rows.map((row) => row.map(quote).join(';')).join('\r\n') + '\r\n');
  return true;
}

/** The interface receives { data } or { error }, because Electron drops custom error fields. */
function registerHandlers() {
  for (const [name, handler] of Object.entries(handlers)) {
    ipcMain.handle(name, async (event, ...args) => {
      if (event.senderFrame?.url !== pathToFileURL(PAGE).href) {
        return { error: { code: 'unexpected', details: { message: 'Unknown sender' } } };
      }
      try {
        return { data: await handler(...args) };
      } catch (error) {
        if (error.name === 'AppError') {
          return { error: { code: error.code, details: error.details } };
        }
        console.error(`${name} failed:`, error);
        return { error: { code: 'unexpected', details: { message: error.message } } };
      }
    });
  }
}

/** On Linux without a keyring Electron would use a fixed key, which protects nothing. */
function createVault() {
  const available = safeStorage.isEncryptionAvailable()
    && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text');
  return {
    available,
    encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
    decrypt: (text) => safeStorage.decryptString(Buffer.from(text, 'base64')),
  };
}

function createWindow() {
  window = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 820,
    minHeight: 560,
    show: false,
    autoHideMenuBar: true,
    title: 'Synology to Immich',
    webPreferences: { preload: join(import.meta.dirname, 'preload.cjs'), sandbox: true },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.once('ready-to-show', () => window.show());
  window.on('closed', () => {
    window = null;
  });
  window.loadFile(PAGE);
}

async function start() {
  const folder = app.getPath('userData');
  service = new Service({
    settings: await Settings.load(join(folder, 'settings.json'), createVault()),
    links: await AlbumLinks.load(join(folder, 'album-links.json')),
  });
  registerHandlers();
  createWindow();
}

/** Logs out of Synology first, but never keeps the app open for it. */
function logOutBeforeQuit(event) {
  if (!service) {
    return;
  }
  event.preventDefault();
  const closing = service.close();
  service = null;
  Promise.race([closing, new Promise((resolve) => setTimeout(resolve, 2000))]).finally(() => app.quit());
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => window?.focus());
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', logOutBeforeQuit);
  // Not awaited at the top level: Electron only becomes ready after this file has loaded
  app.whenReady().then(start).catch((error) => {
    dialog.showErrorBox('Synology to Immich kan niet starten', error.message);
    app.exit(1);
  });
} else {
  app.quit();
}
