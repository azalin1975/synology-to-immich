import { app, BrowserWindow, dialog, shell } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AppError } from '../core/app-error.js';
import { AlbumLinks } from './album-links.js';
import { AppUpdater } from './app-updater.js';
import { ChecksumStore } from './checksum-store.js';
import { installPackage } from './install-package.js';
import { registerHandlers } from './ipc-handlers.js';
import { mayGainPrivileges } from './may-gain-privileges.js';
import { ProgressThrottle } from './progress-throttle.js';
import { saveCsv } from './save-csv.js';
import { Service } from './service.js';
import { chooseSettingsFile, saveSettingsFile } from './settings-file-dialogs.js';
import { Settings } from './settings.js';
import { startAfterExit } from './start-after-exit.js';
import { createVault } from './vault.js';

const PAGE = join(import.meta.dirname, '../renderer/index.html');

const REPOSITORY = 'https://github.com/azalin1975/synology-to-immich';
const LATEST_RELEASE = 'https://api.github.com/repos/azalin1975/synology-to-immich/releases/latest';
const LINKS = {
  source: REPOSITORY,
  releases: `${REPOSITORY}/releases`,
  license: `${REPOSITORY}/blob/main/LICENSE`,
  notices: `${REPOSITORY}/blob/main/THIRD-PARTY-NOTICES.md`,
  synmich: 'https://github.com/t3ksin/synmich',
  immich: 'https://github.com/immich-app/immich',
  fileStationGuide: 'https://cndl.synology.cn/download/Document/Software/DeveloperGuide/Package/FileStation/All/enu/Synology_File_Station_API_Guide.pdf',
  synologyApi: 'https://github.com/N4S4/synology-api',
  electron: 'https://github.com/electron/electron',
  instrumentSans: 'https://github.com/Instrument/instrument-sans',
};

let window = null;
let service = null;
const updater = new AppUpdater({ currentVersion: app.getVersion(), releaseUrl: LATEST_RELEASE, install: installPackage });
const progress = new ProgressThrottle((event) => window?.webContents.send('progress', event));

const handlers = {
  getSettings: () => service.getSettings(),
  saveServers: (servers) => service.saveServers(servers),
  saveSharedSpacePerson: (id) => service.saveSharedSpacePerson(id),
  savePerson: (person) => service.savePerson(person),
  removePerson: (id) => service.removePerson(id),
  exportSettings: async (password) => saveSettingsFile(window, await service.exportSettings(password)),
  chooseSettingsFile: () => chooseSettingsFile(window),
  importSettings: (file, password) => service.importSettings(file, password),
  checkPerson: (id, otp) => service.checkPerson(id, otp),
  fetchAlbums: (id, otp) => service.fetchAlbums(id, otp),
  copyAlbums: (request) => service.copyAlbums(request, (event) => progress.report(event)),
  uploadSpace: (request) => service.uploadSpace(request, (event) => progress.report(event)),
  checkTransfer: (request) => service.checkTransfer(request, (event) => progress.report(event)),
  syncSharedFolder: (request) => service.syncSharedFolder(request, (event) => progress.report(event)),
  findThumbnails: (personId) => service.findThumbnails(personId, (event) => progress.report(event)),
  trashThumbnails: (personId, assetIds) =>
    service.trashThumbnails(personId, assetIds, (event) => progress.report(event)),
  cancel: () => service.cancel(),
  saveCsv: (suggestedName, rows) => saveCsv(window, suggestedName, rows),
  getAbout: () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    dataFolder: app.getPath('userData'),
  }),
  checkForUpdate: () => updater.check(),
  installUpdate,
  cancelUpdate: () => updater.cancel(),
  // Only known links, so the interface can never open something else
  openLink: (name) => Object.hasOwn(LINKS, name) && shell.openExternal(LINKS[name]),
};

/** Restarts the app after the update, so it may not be copying photos. */
async function installUpdate() {
  if (service.isRunning) {
    throw new AppError('busy');
  }
  if (!await mayGainPrivileges()) {
    throw new AppError('update-reopen');
  }
  await updater.update((event) => window?.webContents.send('update-progress', event));
  startAfterExit(process.pid, process.execPath, process.argv.slice(1));
  app.quit();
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
    checksumStore: await ChecksumStore.load(join(folder, 'photo-checksums.json')),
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
  Promise.race([closing, new Promise((resolve) => setTimeout(resolve, 2000))])
    // Not immediately: Electron ignores quit() until it has handled that this event was prevented
    .finally(() => setImmediate(() => app.quit()));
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
