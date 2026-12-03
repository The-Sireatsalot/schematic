const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld(
  'schematicDesktop',
  Object.freeze({
    desktop: true,
    platform: process.platform,
    electron: process.versions.electron,
    /** Open a project file; the main process owns the native dialog. */
    openProjectFile: (filePath) =>
      ipcRenderer.invoke('project:open', typeof filePath === 'string' && filePath ? filePath : null),
    /** Save a project file; with a path it writes in place, otherwise it asks. */
    saveProjectFile: (text, filePath) =>
      ipcRenderer.invoke(
        'project:save',
        typeof text === 'string' ? text : null,
        typeof filePath === 'string' && filePath ? filePath : null
      ),
  })
);
