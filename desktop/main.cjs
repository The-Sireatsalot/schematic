const { app, BrowserWindow, Menu, dialog, shell, protocol, ipcMain, net } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP_SCHEME = 'app';
const APP_HOST = 'schematic';
const APP_URL = `${APP_SCHEME}://${APP_HOST}`;
const SMOKE = process.env.SCHEMATIC_SMOKE === '1';

// Update feed: the newest published GitHub release. A fork or a test run can
// point SCHEMATIC_UPDATE_FEED at any URL that returns the same JSON shape.
const UPDATE_REPO = 'The-Sireatsalot/schematic';
const UPDATE_FEED = process.env.SCHEMATIC_UPDATE_FEED || `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
const UPDATE_FIRST_DELAY_MS = 8 * 1000;
const UPDATE_POLL_MS = 30 * 60 * 1000;
const FEED_TIMEOUT_MS = 15 * 1000;
const DOWNLOAD_STALL_MS = 2 * 60 * 1000;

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

/* -------------------------------------------------------------------------- */
/*  Project files                                                              */
/* -------------------------------------------------------------------------- */

const MAX_PROJECT_BYTES = 5 * 1024 * 1024;

function recentFile() {
  return path.join(app.getPath('userData'), 'recent-projects.json');
}

function recentList() {
  try {
    const parsed = JSON.parse(fs.readFileSync(recentFile(), 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry) => typeof entry === 'string' && fs.existsSync(entry)).slice(0, 8);
  } catch {
    return [];
  }
}

function writeRecent(list) {
  try {
    fs.mkdirSync(path.dirname(recentFile()), { recursive: true });
    fs.writeFileSync(recentFile(), JSON.stringify(list.slice(0, 8), null, 2));
  } catch {
    // A recent list is a convenience; losing it must not block a save.
  }
}

function rememberFile(file) {
  const list = recentList().filter((entry) => entry !== file);
  list.unshift(file);
  writeRecent(list);
}

async function readProjectFile(file) {
  const stat = await fs.promises.stat(file);
  if (!stat.isFile()) throw new Error('That path is not a file.');
  if (stat.size > MAX_PROJECT_BYTES) throw new Error('That file is larger than the 5 MB limit.');
  return fs.promises.readFile(file, 'utf8');
}

async function writeProjectFile(file, text) {
  if (typeof file !== 'string' || !file) throw new Error('No file path.');
  if (typeof text !== 'string') throw new Error('No project text.');
  if (Buffer.byteLength(text, 'utf8') > MAX_PROJECT_BYTES) throw new Error('That project is larger than the 5 MB limit.');
  await fs.promises.writeFile(file, text, 'utf8');
  rememberFile(file);
  return file;
}

function fileError(error) {
  return error instanceof Error ? error.message : String(error);
}

function registerFileIpc() {
  ipcMain.handle('file:open', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Schematic project', extensions: ['json'] }],
    });
    const file = result.filePaths?.[0];
    if (result.canceled || !file) return null;
    try {
      return { path: file, text: await readProjectFile(file) };
    } catch (error) {
      return { path: file, error: fileError(error) };
    }
  });

  ipcMain.handle('file:read', async (_event, file) => {
    if (typeof file !== 'string' || !file) return { error: 'No file path.' };
    try {
      return { path: file, text: await readProjectFile(file) };
    } catch (error) {
      return { path: file, error: fileError(error) };
    }
  });

  ipcMain.handle('file:save', async (_event, file, text) => {
    if (typeof file !== 'string' || !file) return { error: 'No file path.' };
    try {
      await writeProjectFile(file, text);
      return { path: file };
    } catch (error) {
      return { error: fileError(error) };
    }
  });

  ipcMain.handle('file:saveAs', async (_event, name, text) => {
    const safeName = String(name ?? 'project').replace(/[^a-z0-9 _-]+/gi, '').trim() || 'project';
    const result = await dialog.showSaveDialog({
      defaultPath: path.join(app.getPath('documents'), `${safeName}.schematic.json`),
      filters: [{ name: 'Schematic project', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return null;
    try {
      await writeProjectFile(result.filePath, text);
      return { path: result.filePath };
    } catch (error) {
      return { error: fileError(error) };
    }
  });

  ipcMain.handle('file:recent', () => recentList());
}

/* -------------------------------------------------------------------------- */
/*  Updates                                                                    */
/* -------------------------------------------------------------------------- */

let updateState = { status: 'idle', current: app.getVersion() };
let pendingRelease = null;
let downloadedFile = null;
let downloadTask = null;

function setUpdateState(next) {
  updateState = { ...updateState, ...next, current: app.getVersion(), pendingDownload: Boolean(pendingRelease) };
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('update:status', updateState);
  }
  return updateState;
}

function versionParts(value) {
  return String(value ?? '')
    .trim()
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
}

function isNewerVersion(candidate, current) {
  const a = versionParts(candidate);
  const b = versionParts(current);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const left = a[i] ?? 0;
    const right = b[i] ?? 0;
    if (left > right) return true;
    if (left < right) return false;
  }
  return false;
}

function isAllowedAssetUrl(value) {
  try {
    const url = new URL(String(value));
    if (url.protocol === 'https:') return true;
    // Plain HTTP is only for a local test feed.
    return url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
  } catch {
    return false;
  }
}

function pickWindowsInstaller(release) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const installer = assets.find(
    (asset) => typeof asset?.name === 'string' && /\.exe$/i.test(asset.name) && !/uninstaller/i.test(asset.name)
  );
  if (!installer || !isAllowedAssetUrl(installer.browser_download_url)) return null;
  const fileName = path.basename(String(installer.name)).replace(/[^A-Za-z0-9._-]/g, '_');
  if (!/\.exe$/i.test(fileName)) return null;
  return {
    url: String(installer.browser_download_url),
    fileName,
    size: Number(installer.size) || 0,
  };
}

function updatesAvailable() {
  // In a dev run there is no installed app to replace, unless a feed is given
  // explicitly (that is how the update flow gets tested).
  return app.isPackaged || Boolean(process.env.SCHEMATIC_UPDATE_FEED);
}

async function checkForUpdates({ manual = false } = {}) {
  if (!updatesAvailable()) {
    return setUpdateState({ status: 'idle', message: 'Updates are only checked by the installed app.' });
  }
  if (updateState.status === 'downloading' || updateState.status === 'downloaded') return updateState;
  // A background check stays quiet: it must not blink the banner or nag.
  if (manual) setUpdateState({ status: 'checking', manual: true, message: '' });
  try {
    const response = await net.fetch(UPDATE_FEED, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'Schematic-Updater' },
      cache: 'no-store',
      signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
    });
    if (response.status === 404) {
      // The repository has no release yet, or it is not visible to the app.
      pendingRelease = null;
      return setUpdateState({
        status: 'unavailable',
        manual,
        version: app.getVersion(),
        message: `No release has been published for ${UPDATE_REPO} yet.`,
      });
    }
    if (response.status === 403 || response.status === 429) {
      throw new Error('GitHub is limiting update checks right now. Try again in a few minutes.');
    }
    if (!response.ok) throw new Error(`the update feed answered ${response.status}`);
    const release = await response.json();
    const version = String(release?.tag_name ?? release?.name ?? '').trim().replace(/^v/i, '');
    if (release?.draft || release?.prerelease) {
      return setUpdateState({ status: 'up-to-date', manual, version: app.getVersion(), message: `You are on the latest version (${app.getVersion()}).` });
    }
    const installer = pickWindowsInstaller(release);
    if (!version || !installer) throw new Error('the newest release has no Windows installer');
    if (!isNewerVersion(version, app.getVersion())) {
      pendingRelease = null;
      return setUpdateState({
        status: 'up-to-date',
        manual,
        version: app.getVersion(),
        message: `Schematic ${app.getVersion()} is the latest version.`,
      });
    }
    // A background check must not bring a dismissed prompt back. A manual check may.
    if (!manual && updateState.status === 'available' && updateState.version === version) return updateState;
    pendingRelease = { version, ...installer };
    return setUpdateState({
      status: 'available',
      manual,
      version,
      percent: 0,
      message: `Schematic ${version} is available.`,
    });
  } catch (error) {
    // A failed background check must not remove a prompt the user can still act on.
    if (!manual && (updateState.status === 'available' || updateState.status === 'downloaded')) return updateState;
    const detail = error instanceof Error ? error.message : String(error);
    return setUpdateState({ status: 'error', manual, message: `Could not check for updates: ${detail}` });
  }
}

async function downloadUpdate() {
  if (!pendingRelease) return setUpdateState({ status: 'error', message: 'There is no update to download.' });
  if (updateState.status === 'downloaded') return updateState;
  if (downloadTask) return downloadTask;

  downloadTask = (async () => {
    setUpdateState({ status: 'downloading', percent: 0 });
    const target = path.join(app.getPath('userData'), 'updates', pendingRelease.fileName);
    const partial = `${target}.part`;
    // Stop a download that stops sending bytes, so the banner cannot hang forever.
    const controller = new AbortController();
    let lastBytesAt = Date.now();
    const watchdog = setInterval(() => {
      if (Date.now() - lastBytesAt > DOWNLOAD_STALL_MS) controller.abort(new Error('the download stalled'));
    }, 15 * 1000);
    let stream;
    try {
      const response = await net.fetch(pendingRelease.url, { cache: 'no-store', signal: controller.signal });
      if (!response.ok || !response.body) throw new Error(`download failed (${response.status})`);
      const total = Number(response.headers.get('content-length')) || pendingRelease.size || 0;
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      stream = fs.createWriteStream(partial);
      const reader = response.body.getReader();
      let received = 0;
      let shown = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        lastBytesAt = Date.now();
        received += value.byteLength;
        if (!stream.write(Buffer.from(value))) {
          await new Promise((resolve) => stream.once('drain', resolve));
        }
        if (total > 0) {
          const percent = Math.min(99, Math.floor((received / total) * 100));
          if (percent !== shown) {
            shown = percent;
            setUpdateState({ status: 'downloading', percent });
          }
        }
      }
      await new Promise((resolve, reject) => stream.end((error) => (error ? reject(error) : resolve())));
      stream = null;
      if (total > 0 && received !== total) throw new Error('the download stopped early');
      await fs.promises.rename(partial, target);
      downloadedFile = target;
      return setUpdateState({
        status: 'downloaded',
        percent: 100,
        message: `Schematic ${pendingRelease.version} is ready to install.`,
      });
    } catch (error) {
      if (stream) stream.destroy();
      await fs.promises.rm(partial, { force: true }).catch(() => {});
      downloadedFile = null;
      const detail = error instanceof Error ? error.message : String(error);
      return setUpdateState({ status: 'error', manual: true, message: `Could not download the update: ${detail}` });
    } finally {
      clearInterval(watchdog);
      downloadTask = null;
    }
  })();

  return downloadTask;
}

let installing = false;

function installUpdate() {
  if (!downloadedFile || installing) return updateState;
  installing = true;
  const installer = downloadedFile;
  app.once('will-quit', () => {
    try {
      // --updated is electron-builder's update flag: it waits for this app to
      // close, skips the "already installed" page and starts the new version.
      const child = spawn(installer, ['--updated'], { detached: true, stdio: 'ignore' });
      child.unref();
    } catch {
      // If the installer cannot start, the app has already closed; the saved
      // file stays in the updates folder so the user can run it by hand.
    }
  });
  setImmediate(() => app.quit());
  return updateState;
}

function registerUpdateIpc() {
  ipcMain.handle('update:check', (_event, manual) => checkForUpdates({ manual: manual === true }));
  ipcMain.handle('update:status', () => updateState);
  ipcMain.handle('update:download', () => downloadUpdate());
  ipcMain.handle('update:install', () => installUpdate());
}

function scheduleUpdateChecks() {
  if (SMOKE) return;
  setTimeout(() => void checkForUpdates(), UPDATE_FIRST_DELAY_MS);
  setInterval(() => void checkForUpdates(), UPDATE_POLL_MS);
}

/* -------------------------------------------------------------------------- */
/*  Window                                                                     */
/* -------------------------------------------------------------------------- */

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
      additionalArguments: [`--schematic-version=${app.getVersion()}`],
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

async function readUpdateBanner(win) {
  return win.webContents.executeJavaScript(`(() => {
    const banner = document.querySelector('.update-banner');
    return banner ? (banner.innerText || '').replace(/\\s+/g, ' ').trim() : null;
  })()`);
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
      desktopVersion: window.schematicDesktop?.version ?? null,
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

  let save = null;
  if (process.env.SCHEMATIC_SMOKE_SAVE === '1') {
    save = {};
    const file = path.join(app.getPath('userData'), 'smoke-project.schematic.json');
    try {
      await writeProjectFile(file, JSON.stringify({ smoke: true }));
      const text = await readProjectFile(file);
      save.bytes = Buffer.byteLength(text, 'utf8');
      save.ok = text.includes('smoke');
      save.recent = recentList().includes(file);
      fs.unlinkSync(file);
      if (!save.ok) errors.push('file smoke: the saved text did not read back');
      if (!save.recent) errors.push('file smoke: the saved path was not remembered');
    } catch (error) {
      errors.push(`file smoke: ${String(error)}`);
    }
  }

  let run = null;
  if (process.env.SCHEMATIC_SMOKE_RUN === '1') {
    run = {};
    try {
      await win.webContents.executeJavaScript(`(() => {
        const button = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Graph');
        button?.click();
        return Boolean(button);
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 600));
      const clicked = await win.webContents.executeJavaScript(`(() => {
        const button = document.querySelector('.run-button');
        button?.click();
        return Boolean(button);
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 900));
      run.clicked = clicked;
      run.text = await win.webContents.executeJavaScript(`(() => (document.querySelector('.run-panel')?.innerText || '').replace(/\\s+/g, ' ').trim())()`);
      if (!clicked) errors.push('run button was not found');
      if (!String(run.text || '').includes('Hello, Buffy')) errors.push('run output did not show the seed greeting');
      if (shotPath) await capture(shotPath.replace(/\.png$/i, '.run.png'));
    } catch (error) {
      errors.push(`run smoke: ${String(error)}`);
    }
  }

  let list = null;
  if (process.env.SCHEMATIC_SMOKE_LIST === '1') {
    list = {};
    try {
      await win.webContents.executeJavaScript(`(() => {
        const button = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Graph');
        button?.click();
        return Boolean(button);
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 500));
      const opened = await win.webContents.executeJavaScript(`(() => {
        const button = document.querySelector('.project-button');
        button?.click();
        return Boolean(button);
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 400));
      const picked = await win.webContents.executeJavaScript(`(() => {
        const button = [...document.querySelectorAll('.project-menu button')].find((b) => b.textContent?.trim() === 'List Sum');
        button?.click();
        return Boolean(button);
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 900));
      const clickedRun = await win.webContents.executeJavaScript(`(() => {
        const button = document.querySelector('.run-button');
        button?.click();
        return Boolean(button);
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 900));
      list.opened = opened;
      list.picked = picked;
      list.clicked = clickedRun;
      list.project = await win.webContents.executeJavaScript(`(() => document.querySelector('.project-name')?.textContent || '')()`);
      list.lines = await win.webContents.executeJavaScript(`(() => [...document.querySelectorAll('.run-line')].map((el) => el.textContent?.trim() || ''))()`);
      list.problems = await win.webContents.executeJavaScript(`(() => document.querySelectorAll('.problem-row').length)()`);
      if (!opened) errors.push('project menu was not found for the list example');
      if (!picked) errors.push('the List Sum example was not found');
      if (!clickedRun) errors.push('the run button was not found for the list example');
      if (JSON.stringify(list.lines) !== JSON.stringify(['13', '3', '10'])) {
        errors.push(`list example output was ${JSON.stringify(list.lines)}`);
      }
      if (list.problems !== 0) errors.push('the list example shows problems');
      if (shotPath) await capture(shotPath.replace(/\.png$/i, '.list.png'));
    } catch (error) {
      errors.push(`list smoke: ${String(error)}`);
    }
  }

  let update = null;
  if (process.env.SCHEMATIC_SMOKE_UPDATE_PROBE === '1') {
    update = {};
    try {
      await checkForUpdates({ manual: true });
      await new Promise((resolve) => setTimeout(resolve, 600));
      update.probePhase = updateState.status;
      update.probeMessage = updateState.message;
      update.probeBanner = await readUpdateBanner(win);
    } catch (error) {
      errors.push(`update probe: ${String(error)}`);
    }
  }
  if (process.env.SCHEMATIC_SMOKE_DISMISS === '1') {
    update = update ?? {};
    try {
      await checkForUpdates({ manual: true });
      await new Promise((resolve) => setTimeout(resolve, 500));
      const task = downloadUpdate();
      await new Promise((resolve) => setTimeout(resolve, 400));
      const clicked = await win.webContents.executeJavaScript(`(() => {
        const button = document.querySelector('.update-banner .toast-close');
        button?.click();
        return Boolean(button);
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 400));
      update.dismissClicked = clicked;
      update.bannerAfterDismiss = await readUpdateBanner(win);
      const done = await task;
      await new Promise((resolve) => setTimeout(resolve, 400));
      update.phaseAfterDownload = done.status;
      update.bannerAfterDownload = await readUpdateBanner(win);
      if (!clicked) errors.push('the dismiss button was not found');
      if (update.bannerAfterDismiss !== null) errors.push('the banner came back during the download');
      if (update.bannerAfterDownload === null) errors.push('the restart prompt did not show after the download');
    } catch (error) {
      errors.push(`dismiss smoke: ${String(error)}`);
    }
  }
  if (process.env.SCHEMATIC_SMOKE_UPDATE === '1') {
    update = {};
    try {
      await checkForUpdates({ manual: true });
      await new Promise((resolve) => setTimeout(resolve, 700));
      update.phaseAfterCheck = updateState.status;
      update.availableBanner = await readUpdateBanner(win);
      if (updateState.status !== 'available') errors.push(`expected a new version, got ${updateState.status}`);
      const download = await downloadUpdate();
      await new Promise((resolve) => setTimeout(resolve, 700));
      update.phaseAfterDownload = download.status;
      update.downloadedBanner = await readUpdateBanner(win);
      update.file = downloadedFile;
      update.fileBytes = downloadedFile ? fs.statSync(downloadedFile).size : 0;
      update.version = updateState.version;
      if (download.status !== 'downloaded') errors.push(`update download ended as ${download.status}`);
      if (update.availableBanner === null) errors.push('the update banner did not show');
      if (shotPath) await capture(shotPath.replace(/\.png$/i, '.update.png'));
    } catch (error) {
      errors.push(`update smoke: ${String(error)}`);
    }
  }

  console.log(`SMOKE_RESULT ${JSON.stringify({ ...result, source, save, run, list, update, errors })}`);
  if (errors.length) process.exitCode = 1;
  app.quit();
}

app.whenReady().then(() => {
  app.setAppUserModelId('com.schematic.ide');
  Menu.setApplicationMenu(null);
  registerAppProtocol();
  registerFileIpc();
  registerUpdateIpc();
  createWindow();
  scheduleUpdateChecks();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
