const { app, BrowserWindow, Menu, shell, protocol, ipcMain, dialog } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PROJECT_FILTERS, readProjectFile, writeProjectFile } = require('./projectFiles.cjs');

const APP_SCHEME = 'app';
const APP_HOST = 'schematic';
const APP_URL = `${APP_SCHEME}://${APP_HOST}`;
const SMOKE = process.env.SCHEMATIC_SMOKE === '1';

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

if (SMOKE) {
  app.disableHardwareAcceleration();
  // A fresh profile makes the smoke test deterministic and leaves the real app's
  // local projects untouched.
  app.setPath('userData', path.join(os.tmpdir(), `schematic-smoke-${process.pid}`));
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
};

function appRoot() {
  // In production app-dist lives inside app.asar; Electron's fs handles asar paths.
  return app.isPackaged ? path.join(__dirname, 'app-dist') : path.join(__dirname, '..', 'dist');
}

function resolveRequest(requestUrl) {
  const root = appRoot();
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(requestUrl).pathname);
  } catch {
    return null;
  }
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  const file = path.resolve(root, `.${pathname}`);
  if (file !== root && !file.startsWith(root + path.sep)) return null;
  return file;
}

async function serveAppFile(request) {
  const file = resolveRequest(request.url);
  if (!file) return new Response('Forbidden', { status: 403 });
  let bytes;
  try {
    bytes = await fs.promises.readFile(file);
  } catch {
    return new Response('Not found', { status: 404 });
  }
  const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  return new Response(bytes, {
    status: 200,
    headers: {
      'content-type': type,
      'cache-control': 'no-cache',
    },
  });
}

function registerAppProtocol() {
  protocol.handle(APP_SCHEME, serveAppFile);
}

/**
 * Project files are the one place the renderer can touch disk, and only through
 * these two handlers. Paths are validated in projectFiles.cjs; dialogs run in
 * the main process so the renderer never needs Node access.
 */
function registerProjectIpc() {
  ipcMain.handle('project:open', async (_event, requestedPath) => {
    let filePath = typeof requestedPath === 'string' && requestedPath ? requestedPath : null;
    if (!filePath) {
      const result = await dialog.showOpenDialog({
        title: 'Open Schematic project',
        filters: PROJECT_FILTERS,
        properties: ['openFile'],
      });
      if (result.canceled || !result.filePaths.length) return { canceled: true };
      filePath = result.filePaths[0];
    }
    try {
      const text = await readProjectFile(filePath);
      return { canceled: false, path: path.resolve(filePath), text };
    } catch (error) {
      return { canceled: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('project:save', async (_event, text, requestedPath) => {
    if (typeof text !== 'string') return { canceled: false, error: 'No project data was given.' };
    let filePath = typeof requestedPath === 'string' && requestedPath ? requestedPath : null;
    if (!filePath) {
      const result = await dialog.showSaveDialog({
        title: 'Save Schematic project',
        defaultPath: path.join(app.getPath('documents'), 'untitled.schematic.json'),
        filters: PROJECT_FILTERS,
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      filePath = result.filePath;
    }
    try {
      const saved = await writeProjectFile(filePath, text);
      return { canceled: false, path: saved };
    } catch (error) {
      return { canceled: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0a0c0f',
    title: 'Schematic',
    show: false,
    useContentSize: true,
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      backgroundThrottling: false,
      offscreen: SMOKE,
    },
  });

  if (!SMOKE) {
    win.once('ready-to-show', () => win.show());
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${APP_URL}/`)) event.preventDefault();
  });

  void win.loadURL(`${APP_URL}/index.html`);

  if (SMOKE) runSmoke(win);
  return win;
}

async function runSmoke(win) {
  const errors = [];
  win.webContents.on('console-message', (...args) => {
    const details = args[1] && typeof args[1] === 'object' ? args[1] : null;
    const level = details ? details.level : args[1];
    const message = details ? details.message : args[2];
    if (level === 'error' || level === 3) errors.push(String(message));
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    errors.push(`render-process-gone: ${JSON.stringify(details)}`);
  });

  await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
  await new Promise((resolve) => setTimeout(resolve, 1800));

  let result = null;
  try {
    result = await win.webContents.executeJavaScript(`(() => ({
      protocol: location.protocol,
      origin: location.origin,
      title: document.title,
      appShell: Boolean(document.querySelector('.app-shell')),
      nodes: document.querySelectorAll('.react-flow__node').length,
      edges: document.querySelectorAll('.react-flow__edge').length,
      zoom: document.querySelector('.zoom-value')?.textContent ?? null,
      problems: document.querySelectorAll('.problem-row').length,
      bodyText: (document.body.innerText || '').slice(0, 300)
    }))()`);
  } catch (error) {
    errors.push(`executeJavaScript: ${String(error)}`);
  }

  const shotPath = process.env.SCHEMATIC_SMOKE_SHOT;
  const capture = async (file) => {
    try {
      const image = await win.webContents.capturePage();
      const png = image.toPNG();
      if (!png.length) errors.push(`capturePage returned an empty image for ${file}`);
      else fs.writeFileSync(file, png);
    } catch (error) {
      errors.push(`capturePage: ${String(error)}`);
    }
  };
  if (shotPath) await capture(shotPath);

  let source = null;
  try {
    const clicked = await win.webContents.executeJavaScript(`(() => {
      const button = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Source');
      button?.click();
      return Boolean(button);
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 700));
    source = await win.webContents.executeJavaScript(`(() => ({
      clicked: ${clicked ? 'true' : 'false'},
      sourceMode: Boolean(document.querySelector('.source-mode')),
      editors: document.querySelectorAll('.cm-editor').length,
      applyButton: Boolean([...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Apply to Graph'))),
      sourceText: (document.querySelector('.source-mode .cm-content')?.innerText || '').slice(0, 120)
    }))()`);
    if (!source.sourceMode || !source.editors || !source.applyButton) errors.push('source mode did not render correctly');
    if (shotPath) await capture(shotPath.replace(/\.png$/i, '.source.png'));
  } catch (error) {
    errors.push(`source mode: ${String(error)}`);
  }

  console.log(`SMOKE_RESULT ${JSON.stringify({ ...result, source, errors })}`);
  if (errors.length) process.exitCode = 1;
  app.quit();
}

app.whenReady().then(() => {
  app.setAppUserModelId('com.schematic.ide');
  Menu.setApplicationMenu(null);
  registerAppProtocol();
  registerProjectIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
