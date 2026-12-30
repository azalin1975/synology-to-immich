const { contextBridge, ipcRenderer } = require('electron');

const METHODS = [
  'getSettings', 'saveServers', 'saveSharedSpacePerson', 'savePerson', 'removePerson', 'checkPerson',
  'exportSettings', 'chooseSettingsFile', 'importSettings',
  'fetchAlbums', 'copyAlbums', 'uploadSpace', 'checkTransfer', 'syncSharedFolder', 'cancel', 'saveCsv', 'getAbout', 'openLink',
  'findThumbnails', 'trashThumbnails',
  'checkForUpdate', 'installUpdate', 'cancelUpdate',
];

contextBridge.exposeInMainWorld('api', {
  ...Object.fromEntries(METHODS.map((name) => [name, (...args) => ipcRenderer.invoke(name, ...args)])),
  onProgress: (listener) => ipcRenderer.on('progress', (event, progress) => listener(progress)),
  /** Returns a function that stops listening. */
  onUpdateProgress: (listener) => {
    const receive = (event, progress) => listener(progress);
    ipcRenderer.on('update-progress', receive);
    return () => ipcRenderer.off('update-progress', receive);
  },
});
