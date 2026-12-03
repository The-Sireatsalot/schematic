/* Real pointer-level canvas checks.
 *
 * Electron's webContents.sendInputEvent feeds Chromium's actual input pipeline,
 * so these are the same mouse/wheel events a person produces. The hidden window
 * never touches the real desktop. Run via scripts/verify-canvas.ts.
 */
const { app, BrowserWindow, protocol } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const ORIGIN = 'app://schematic';
const WIDTH = 1440;
const HEIGHT = 900;
const DELAY = 80;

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
};

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

app.disableHardwareAcceleration();
const userData = path.join(os.tmpdir(), `schematic-canvas-${process.pid}`);
app.setPath('userData', userData);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function resolveRequest(requestUrl) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(requestUrl).pathname);
  } catch {
    return null;
  }
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  const file = path.resolve(DIST, `.${pathname}`);
  if (file !== DIST && !file.startsWith(DIST + path.sep)) return null;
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
  return new Response(bytes, {
    status: 200,
    headers: {
      'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    },
  });
}

function createWindow() {
  return new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    useContentSize: true,
    show: false,
    backgroundColor: '#0a0c0f',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
}

async function main() {
  await app.whenReady();
  protocol.handle('app', serveAppFile);
  const win = createWindow();
  const consoleErrors = [];
  win.webContents.on('console-message', (...args) => {
    const details = args[1] && typeof args[1] === 'object' ? args[1] : null;
    const level = details ? details.level : args[1];
    const message = details ? details.message : args[2];
    if (level === 'error' || level === 3) consoleErrors.push(String(message));
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    consoleErrors.push(`render-process-gone: ${JSON.stringify(details)}`);
  });
  win.webContents.on('did-fail-load', (_event, code, description) => {
    consoleErrors.push(`did-fail-load: ${code} ${description}`);
  });
  const loaded = new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
  await win.loadURL(`${ORIGIN}/index.html`);
  await loaded;
  await sleep(1800);

  const evalJs = (source) => win.webContents.executeJavaScript(source);
  const read = () =>
    evalJs(`(() => {
      const rect = (el) => { const r = el.getBoundingClientRect(); return { x:r.x, y:r.y, w:r.width, h:r.height, cx:r.x+r.width/2, cy:r.y+r.height/2 }; };
      const nodes = [...document.querySelectorAll('.react-flow__node')].map((el) => ({
        id: el.getAttribute('data-id'),
        selected: el.classList.contains('selected'),
        rect: rect(el),
      }));
      const handles = [...document.querySelectorAll('.bp-handle')].map((el) => ({
        node: el.getAttribute('data-nodeid'),
        handle: el.getAttribute('data-handleid'),
        kind: el.classList.contains('exec') ? 'exec' : 'data',
        side: el.classList.contains('left') ? 'left' : 'right',
        connected: el.classList.contains('connected'),
        title: el.getAttribute('title'),
        rect: rect(el),
      }));
      const searchEl = document.querySelector('.context-search');
      const search = searchEl ? {
        rect: rect(searchEl),
        items: [...searchEl.querySelectorAll('.context-item')].map((el) => ({
          text: el.textContent.trim(),
          label: el.querySelector('.context-item-text > span')?.textContent?.trim() ?? el.textContent.trim(),
          description: el.querySelector('.context-item-text > small')?.textContent?.trim() ?? '',
          rect: rect(el),
        })),
        banner: searchEl.querySelector('.context-source-banner')?.innerText ?? '',
        placeholder: searchEl.querySelector('input')?.getAttribute('placeholder') ?? '',
      } : null;
      return {
        nodes,
        handles,
        edges: [...document.querySelectorAll('.react-flow__edge')].map((el) => el.getAttribute('data-id')),
        zoom: document.querySelector('.zoom-value')?.textContent ?? null,
        viewport: document.querySelector('.react-flow__viewport')?.style.transform ?? null,
        pane: (() => { const el = document.querySelector('.react-flow__pane'); return el ? rect(el) : null; })(),
        search,
        selected: [...document.querySelectorAll('.react-flow__node.selected')].map((el) => el.getAttribute('data-id')),
        errors: [...document.querySelectorAll('.problem-row.error')].map((el) => el.innerText.trim()),
        warnings: [...document.querySelectorAll('.problem-row.warning')].map((el) => el.innerText.trim()),
        code: document.querySelector('.code-preview .cm-content')?.innerText ?? '',
      };
    })()`);

  const send = async (type, x, y, extra = {}) => {
    win.webContents.sendInputEvent({
      type,
      x: Math.round(x),
      y: Math.round(y),
      clickCount: 1,
      ...extra,
    });
    await sleep(DELAY);
  };
  const click = async (x, y, button = 'left', modifiers = []) => {
    await send('mouseMove', x, y, { modifiers });
    await send('mouseDown', x, y, { button, modifiers });
    await send('mouseUp', x, y, { button, modifiers });
    await sleep(220);
  };
  const drag = async (fromX, fromY, toX, toY, button = 'left', modifiers = []) => {
    await send('mouseMove', fromX, fromY, { modifiers });
    await send('mouseDown', fromX, fromY, { button, modifiers });
    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      await send('mouseMove', fromX + ((toX - fromX) * i) / steps, fromY + ((toY - fromY) * i) / steps, {
        button,
        modifiers,
      });
    }
    await send('mouseUp', toX, toY, { button, modifiers });
    await sleep(300);
  };
  const key = async (keyCode, modifiers = []) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    await sleep(300);
  };

  const result = { checks: [], details: {}, consoleErrors };
  const check = (condition, label, detail) => {
    result.checks.push({ label, ok: Boolean(condition), detail });
    if (!condition) result.details.failed ??= [];
    if (!condition) result.details.failed.push({ label, detail });
    console.log(`${condition ? 'ok' : 'FAIL'}  ${label}${detail ? `  ${JSON.stringify(detail)}` : ''}`);
  };

  const initial = await read();
  result.details.initial = { nodes: initial.nodes.length, edges: initial.edges.length, zoom: initial.zoom, pane: initial.pane };
  check(initial.nodes.length === 6 && initial.edges.length === 5, 'seed graph is ready', result.details.initial);

  // 1. Right-click empty canvas opens search, then a real click inserts a node.
  const empty = { x: initial.pane.x + 100, y: initial.pane.y + initial.pane.h - 100 };
  await click(empty.x, empty.y, 'right');
  const contextMenu = await read();
  check(Boolean(contextMenu.search), 'right-click on empty canvas opens node search', { empty, search: contextMenu.search?.rect });
  console.log('DEBUG after right-click', JSON.stringify({ nodes: contextMenu.nodes.length, edges: contextMenu.edges.length, search: Boolean(contextMenu.search) }));
  result.details.rightClickItems = contextMenu.search?.items.map((item) => item.label).slice(0, 12);
  const printItem = contextMenu.search?.items.find((item) => item.label === 'Print');
  check(Boolean(printItem), 'right-click search lists Print', { items: result.details.rightClickItems });
  if (printItem) {
    await click(printItem.rect.cx, printItem.rect.cy);
    await sleep(800);
    const afterInsert = await read();
    console.log('DEBUG after insert', JSON.stringify({ nodes: afterInsert.nodes.length, edges: afterInsert.edges.length, code: afterInsert.code.slice(0, 100), errors: afterInsert.errors.length }));
    check(afterInsert.nodes.length === 7, 'picking a search result inserts a node', {
      nodes: afterInsert.nodes.length,
      edges: afterInsert.edges.length,
    });
    check(!afterInsert.search, 'search closes after choosing a node');
    await click(empty.x, empty.y);
    await key('Z', ['control']);
    const afterUndoInsert = await read();
    check(afterUndoInsert.nodes.length === 6, 'Ctrl+Z undoes the inserted node', {
      nodes: afterUndoInsert.nodes.length,
      edges: afterUndoInsert.edges.length,
    });
  }

  // 2. Drag an exec output pin into empty space and auto-wire the chosen node.
  const beforeExecDrag = await read();
  const entry = beforeExecDrag.nodes.find((node) => node.id.includes('_entry')) ?? beforeExecDrag.nodes[0];
  const execOut = beforeExecDrag.handles.find(
    (handle) => handle.node === entry.id && handle.kind === 'exec' && handle.side === 'right'
  );
  check(Boolean(execOut), 'seed graph exposes a source execution pin', { entry: entry.id, handles: beforeExecDrag.handles.length });
  if (execOut) {
    const release = { x: beforeExecDrag.pane.x + 650, y: beforeExecDrag.pane.y + beforeExecDrag.pane.h - 130 };
    await drag(execOut.rect.cx, execOut.rect.cy, release.x, release.y);
    const execSearch = await read();
    const execLabels = execSearch.search?.items.map((item) => item.label) ?? [];
    result.details.execSearch = {
      banner: execSearch.search?.banner,
      placeholder: execSearch.search?.placeholder,
      items: execLabels,
    };
    check(Boolean(execSearch.search), 'dragging an exec pin into empty space opens search', result.details.execSearch);
    check(execLabels.includes('Print'), 'exec-pin search contains Print', { items: execLabels });
    check(
      !execLabels.includes('Literal') && !execLabels.includes('Operator') && !execLabels.includes('String Length') && !execLabels.includes('Get Variable'),
      'exec-pin search excludes pure data nodes',
      { items: execLabels }
    );
    const execSequence = execSearch.search?.items.find((item) => item.label === 'Sequence');
    if (execSequence) {
      await click(execSequence.rect.cx, execSequence.rect.cy);
      await sleep(800);
      const afterExecWire = await read();
      const newNode = afterExecWire.nodes.find((node) => !initial.nodes.some((before) => before.id === node.id));
      const newInput = newNode
        ? afterExecWire.handles.find((handle) => handle.node === newNode.id && handle.handle === 'in' && handle.side === 'left')
        : null;
      result.details.execWire = {
        nodes: afterExecWire.nodes.length,
        edges: afterExecWire.edges.length,
        errors: afterExecWire.errors,
        newInputConnected: newInput?.connected,
      };
      check(afterExecWire.nodes.length === 7, 'exec auto-wire inserts the chosen node', result.details.execWire);
      check(Boolean(newInput?.connected), 'exec auto-wire connects the dragged pin to the new node input', result.details.execWire);
      check(afterExecWire.errors.length === 0, 'generated source has no errors after exec auto-wire', result.details.execWire);
      await click(empty.x, empty.y);
      await key('Z', ['control']);
      await sleep(700);
      const afterExecUndo = await read();
      check(
        afterExecUndo.nodes.length === 6 && afterExecUndo.edges.length === 5,
        'Ctrl+Z undoes the exec auto-wire node and edge',
        { nodes: afterExecUndo.nodes.length, edges: afterExecUndo.edges.length }
      );
    }
  }

  // 3. Drag a data output into empty space; only input-compatible nodes appear.
  const beforeDataDrag = await read();
  const dataOut = beforeDataDrag.handles.find(
    (handle) => handle.kind === 'data' && handle.side === 'right' && handle.connected && /String pin/.test(handle.title ?? '')
  );
  check(Boolean(dataOut), 'seed graph exposes a connected string data pin', { handles: beforeDataDrag.handles.length });
  if (dataOut) {
    const dataRelease = { x: beforeDataDrag.pane.x + 520, y: beforeDataDrag.pane.y + beforeDataDrag.pane.h - 150 };
    await drag(dataOut.rect.cx, dataOut.rect.cy, dataRelease.x, dataRelease.y);
    const dataSearch = await read();
    const dataLabels = dataSearch.search?.items.map((item) => item.label) ?? [];
    result.details.dataSearch = {
      banner: dataSearch.search?.banner,
      placeholder: dataSearch.search?.placeholder,
      items: dataLabels,
    };
    check(Boolean(dataSearch.search), 'dragging a data pin into empty space opens search', result.details.dataSearch);
    check(dataLabels.includes('String Length') && dataLabels.includes('Print'), 'string-pin search includes matching nodes', {
      items: dataLabels,
    });
    check(
      !dataLabels.includes('Branch') && !dataLabels.includes('Math') && !dataLabels.includes('Literal') && !dataLabels.includes('Get Variable'),
      'string-pin search excludes incompatible nodes',
      { items: dataLabels }
    );
    const stringLength = dataSearch.search?.items.find((item) => item.label === 'String Length');
    if (stringLength) {
      await click(stringLength.rect.cx, stringLength.rect.cy);
      await sleep(800);
      const afterDataWire = await read();
      const newNode = afterDataWire.nodes.find((node) => !initial.nodes.some((before) => before.id === node.id));
      const newInput = newNode
        ? afterDataWire.handles.find((handle) => handle.node === newNode.id && handle.side === 'left' && handle.kind === 'data' && handle.connected)
        : null;
      result.details.dataWire = {
        nodes: afterDataWire.nodes.length,
        edges: afterDataWire.edges.length,
        errors: afterDataWire.errors,
        newInputConnected: newInput?.connected,
      };
      check(afterDataWire.nodes.length === 7, 'data auto-wire inserts the chosen node', result.details.dataWire);
      check(afterDataWire.edges.length === 6, 'data auto-wire creates exactly one wire', result.details.dataWire);
      check(Boolean(newInput?.connected), 'data auto-wire connects the dragged pin to the new node input', result.details.dataWire);
      check(afterDataWire.errors.length === 0, 'generated source has no errors after data auto-wire', result.details.dataWire);
      await click(empty.x, empty.y);
      await key('Z', ['control']);
      await sleep(700);
      const afterDataUndo = await read();
      check(
        afterDataUndo.nodes.length === 6 && afterDataUndo.edges.length === 5,
        'Ctrl+Z undoes the data auto-wire node and edge',
        { nodes: afterDataUndo.nodes.length, edges: afterDataUndo.edges.length }
      );
    }
  }

  // 4. Alt+click a connected pin removes its wires, and undo restores them.
  const beforeBreak = await read();
  const breakPin = beforeBreak.handles.find(
    (handle) => handle.node === entry.id && handle.kind === 'exec' && handle.side === 'right' && handle.connected
  );
  check(Boolean(breakPin), 'entry exec pin is connected before breaking', { handles: beforeBreak.handles.length });
  const edgesBeforeBreak = beforeBreak.edges.length;
  if (breakPin) {
    await click(breakPin.rect.cx, breakPin.rect.cy, 'left', ['alt']);
    await sleep(700);
    const afterBreak = await read();
    result.details.breakLinks = {
      edgesBefore: edgesBeforeBreak,
      edgesAfter: afterBreak.edges.length,
      errors: afterBreak.errors,
      pinStillConnected: afterBreak.handles.find(
        (handle) => handle.node === entry.id && handle.kind === 'exec' && handle.side === 'right'
      )?.connected,
    };
    check(afterBreak.edges.length === edgesBeforeBreak - 1, 'Alt+click removes the connected pin wires', result.details.breakLinks);
    check(afterBreak.errors.length === 0, 'generated source still compiles after Alt+click', result.details.breakLinks);
    await click(empty.x, empty.y);
    await key('Z', ['control']);
    await sleep(700);
    const afterBreakUndo = await read();
    check(afterBreakUndo.edges.length === edgesBeforeBreak, 'Ctrl+Z restores the wires broken by Alt+click', {
      edges: afterBreakUndo.edges.length,
    });
  }

  // 5. Left-drag marquee selection across the canvas.
  const beforeMarquee = await read();
  const marqueeStart = { x: beforeMarquee.pane.x + 4, y: beforeMarquee.pane.y + 4 };
  const marqueeEnd = {
    x: beforeMarquee.pane.x + beforeMarquee.pane.w - 4,
    y: beforeMarquee.pane.y + beforeMarquee.pane.h - 4,
  };
  console.log(
    'DEBUG marquee target',
    await evalJs(`(() => { const el = document.elementFromPoint(${marqueeStart.x + 20}, ${marqueeStart.y + 20}); return el ? el.className + '|' + el.tagName : 'none'; })()`)
  );
  await drag(marqueeStart.x, marqueeStart.y, marqueeEnd.x, marqueeEnd.y);
  await sleep(500);
  const afterMarquee = await read();
  result.details.marquee = {
    selected: afterMarquee.selected,
    selectedCount: afterMarquee.selected.length,
    total: afterMarquee.nodes.length,
  };
  check(afterMarquee.selected.length > 0, 'left-drag marquee selects nodes', result.details.marquee);
  check(
    afterMarquee.selected.length === afterMarquee.nodes.length,
    'marquee across the canvas selects every seed node',
    result.details.marquee
  );
  await click(empty.x, empty.y);
  const afterClearSelection = await read();
  check(afterClearSelection.selected.length === 0, 'clicking empty canvas clears the marquee selection');

  // 6. Right-drag pans the viewport and does not open the context search.
  const beforePan = await read();
  const panStart = { x: beforePan.pane.x + 60, y: beforePan.pane.y + 60 };
  const panEnd = { x: panStart.x + 120, y: panStart.y + 70 };
  const panNodeBefore = beforePan.nodes.find((node) => node.id === entry.id);
  await drag(panStart.x, panStart.y, panEnd.x, panEnd.y, 'right');
  await sleep(500);
  const afterPan = await read();
  const panNodeAfter = afterPan.nodes.find((node) => node.id === entry.id);
  result.details.pan = {
    viewportBefore: beforePan.viewport,
    viewportAfter: afterPan.viewport,
    nodeBefore: panNodeBefore?.rect,
    nodeAfter: panNodeAfter?.rect,
    searchOpen: Boolean(afterPan.search),
  };
  check(afterPan.viewport !== beforePan.viewport, 'right-drag pans the canvas viewport', result.details.pan);
  check(
    Math.abs((panNodeAfter?.rect.x ?? 0) - (panNodeBefore?.rect.x ?? 0)) > 20 ||
      Math.abs((panNodeAfter?.rect.y ?? 0) - (panNodeBefore?.rect.y ?? 0)) > 20,
    'right-drag moves nodes with the viewport',
    result.details.pan
  );
  check(!afterPan.search, 'right-drag does not open the context search on release', result.details.pan);

  // 7. Wheel zoom follows the cursor and updates the zoom readout.
  const beforeZoom = await read();
  const zoomTarget = beforeZoom.nodes.find((node) => node.id === entry.id)?.rect ?? {
    cx: beforeZoom.pane.cx,
    cy: beforeZoom.pane.cy,
  };
  const wheel = { x: zoomTarget.cx, y: zoomTarget.cy };
  win.webContents.sendInputEvent({ type: 'mouseWheel', x: Math.round(wheel.x), y: Math.round(wheel.y), deltaY: -240, wheelTicksY: -2 });
  await sleep(700);
  const afterZoom = await read();
  result.details.zoom = {
    before: beforeZoom.zoom,
    after: afterZoom.zoom,
    viewportBefore: beforeZoom.viewport,
    viewportAfter: afterZoom.viewport,
  };
  check(afterZoom.zoom !== beforeZoom.zoom, 'wheel zoom updates the zoom percentage readout', result.details.zoom);
  check(afterZoom.viewport !== beforeZoom.viewport, 'wheel zoom changes the viewport transform', result.details.zoom);

  // 8. A final graph edit and undo leaves the seed graph intact.
  const beforeFinalUndo = await read();
  const finalEntry = beforeFinalUndo.nodes.find((node) => node.id.includes('_entry'));
  const finalExec = beforeFinalUndo.handles.find(
    (handle) => handle.node === finalEntry?.id && handle.kind === 'exec' && handle.side === 'right' && handle.connected
  );
  if (finalExec) {
    await click(finalExec.rect.cx, finalExec.rect.cy, 'left', ['alt']);
    await sleep(600);
    const broken = await read();
    await click(empty.x, empty.y);
    await key('Z', ['control']);
    await sleep(700);
    const restored = await read();
    result.details.finalUndo = {
      edgesBefore: beforeFinalUndo.edges.length,
      edgesBroken: broken.edges.length,
      edgesRestored: restored.edges.length,
      nodesRestored: restored.nodes.length,
      errors: restored.errors,
    };
    check(broken.edges.length === beforeFinalUndo.edges.length - 1, 'final Alt+click edit is applied', result.details.finalUndo);
    check(
      restored.edges.length === beforeFinalUndo.edges.length && restored.nodes.length === beforeFinalUndo.nodes.length,
      'final Ctrl+Z restores the seed graph',
      result.details.finalUndo
    );
    check(restored.errors.length === 0, 'restored graph compiles without errors', result.details.finalUndo);
  }

  // Print a result even on an early failure so the harness can be iterated.
  console.log('CANVAS_RESULT ' + JSON.stringify(result));
  await app.quit();
}

main().catch((error) => {
  console.error('CANVAS_HARNESS_ERROR', error);
  app.exit(1);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('quit', () => {
  try {
    fs.rmSync(userData, { recursive: true, force: true });
  } catch {}
});
