const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld(
  'schematicDesktop',
  Object.freeze({
    desktop: true,
    platform: process.platform,
    electron: process.versions.electron,
  })
);
