const { contextBridge, ipcRenderer } = require('electron');

const versionArg = process.argv.find((arg) => arg.startsWith('--schematic-version='));
let statusHandler = null;

ipcRenderer.on('update:status', (_event, status) => {
  if (statusHandler) statusHandler(status);
});

contextBridge.exposeInMainWorld(
  'schematicDesktop',
  Object.freeze({
    desktop: true,
    platform: process.platform,
    electron: process.versions.electron,
    version: versionArg ? versionArg.slice('--schematic-version='.length) : null,
    files: Object.freeze({
      open: () => ipcRenderer.invoke('file:open'),
      read: (file) => ipcRenderer.invoke('file:read', file),
      save: (file, text) => ipcRenderer.invoke('file:save', file, text),
      saveAs: (name, text) => ipcRenderer.invoke('file:saveAs', name, text),
      recent: () => ipcRenderer.invoke('file:recent'),
    }),
    updates: Object.freeze({
      check: () => ipcRenderer.invoke('update:check', true),
      status: () => ipcRenderer.invoke('update:status'),
      download: () => ipcRenderer.invoke('update:download'),
      install: () => ipcRenderer.invoke('update:install'),
      onStatus: (callback) => {
        statusHandler = typeof callback === 'function' ? callback : null;
      },
      offStatus: () => {
        statusHandler = null;
      },
    }),
  })
);
