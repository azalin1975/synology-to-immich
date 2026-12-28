import { app, BrowserWindow, dialog, shell } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AlbumLinks } from './album-links.js';
import { registerHandlers } from './ipc-handlers.js';
import { ProgressThrottle } from './progress-throttle.js';
import { saveCsv } from './save-csv.js';
import { Service } from './service.js';
import { Settings } from './settings.js';
import { createVault } from './vault.js';

const PAGE = join(import.meta.dirname, '../renderer/index.html');

const REPOSITORY = 'https://github.com/azalin1975/synology-to-immich';
const LINKS = { source: REPOSITORY, releases: `${REPOSITORY}/releases` };

let window = null;
let service = null;
const progress = new ProgressThrottle((event) => window?.webContents.send('progress', event));

const handlers = {
  getSettings: () => service.getSettings(),
  saveServers: (servers) => service.saveServers(servers),
  saveSharedSpacePerson: (id) => service.saveSharedSpacePerson(id),
  savePerson: (person) => service.savePerson(person),
  removePerson: (id) => service.removePerson(id),
  checkPerson: (id, otp) => service.checkPerson(id, otp),
  fetchAlbums: (id, otp) => service.fetchAlbums(id, otp),
  copyAlbums: (request) => service.copyAlbums(request, (event) => progress.report(event)),
  uploadSpace: (request) => service.uploadSpace(request, (event) => progress.report(event)),
  cancel: () => service.cancel(),
  saveCsv: (suggestedName, rows) => saveCsv(window, suggestedName, rows),
  getAbout: () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    dataFolder: app.getPath('userData'),
  }),
  // Only known links, so the interface can never open something else
  openLink: (name) => Object.hasOwn(LINKS, name) && shell.openExternal(LINKS[name]),
};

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
  registerHandlers(handlers, pathToFileURL(PAGE).href);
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
