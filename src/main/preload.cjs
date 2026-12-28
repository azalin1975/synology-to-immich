const { contextBridge, ipcRenderer } = require('electron');

const METHODS = [
  'getSettings', 'saveServers', 'saveSharedSpacePerson', 'savePerson', 'removePerson', 'checkPerson',
  'fetchAlbums', 'copyAlbums', 'uploadSpace', 'cancel', 'saveCsv', 'getAbout', 'openLink',
];

contextBridge.exposeInMainWorld('api', {
  ...Object.fromEntries(METHODS.map((name) => [name, (...args) => ipcRenderer.invoke(name, ...args)])),
  onProgress: (listener) => ipcRenderer.on('progress', (event, progress) => listener(progress)),
});
