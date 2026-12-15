// ClickPlay main process: the window, file pickers and folder scanning, the background clicker,
// and keeping the display awake while a playlist is loaded.
const {
  app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeTheme, net, powerSaveBlocker, shell,
} = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const updates = require('./updates');
const pictures = require('./pictures');

const isMac = process.platform === 'darwin';

const AUDIO = ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'oga', 'opus', 'weba'];
const VIDEO = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'ogv'];
const MEDIA = new Set([...AUDIO, ...VIDEO]);

// The top bar's background, so the Windows caption buttons sit on the same colour.
const SURFACE = { light: '#fcf8ff', dark: '#14131a' };
const ON_SURFACE = { light: '#1c1b22', dark: '#e5e1ec' };

// Tests point this at a throwaway folder so they never touch the real playlist.
if (process.env.CLICKPLAY_USER_DATA) app.setPath('userData', process.env.CLICKPLAY_USER_DATA);

// Tests also point the update check at a local server and pretend to be an older version.
const VERSION = process.env.CLICKPLAY_VERSION || app.getVersion();
const UPDATE_URL = process.env.CLICKPLAY_UPDATE_URL || updates.LATEST;

let win = null;
let pendingPaths = argvPaths(process.argv);
let sleepBlocker = null;
let background = { enabled: false, keys: { go: 'PageDown', back: 'PageUp' } };

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const paths = argvPaths(argv);
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
      if (paths.length) win.webContents.send('open-paths', paths);
    }
  });
  app.whenReady().then(start);
}

/** Files and folders passed on the command line ("Open with", a drop on the .exe). */
function argvPaths(argv) {
  const appPath = path.resolve(app.getAppPath());
  return argv.slice(1)
    .filter((a) => !a.startsWith('-'))
    .map((a) => path.resolve(a))
    .filter((p) => p !== appPath && fs.existsSync(p));
}

function overlayColors() {
  const mode = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  return { color: SURFACE[mode], symbolColor: ON_SURFACE[mode], height: 64 };
}

function start() {
  Menu.setApplicationMenu(isMac
    ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }])
    : null);

  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 760,
    minHeight: 560,
    title: 'ClickPlay',
    show: false,
    backgroundColor: overlayColors().color,
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 20, y: 24 } } : { titleBarOverlay: overlayColors() }),
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // Keep fades and the clock running while another window has focus (background clicker).
      backgroundThrottling: false,
      // A click from the background clicker arrives without a user gesture in the page.
      autoplayPolicy: 'no-user-gesture-required',
      spellcheck: false,
    },
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query: { platform: process.platform } });
  win.once('ready-to-show', () => win.show());

  // Dropping a file on the window must add it, never navigate to it; links open in the browser.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('focus', unregisterBackground);
  win.on('blur', registerBackground);
  win.on('closed', () => { win = null; });

  nativeTheme.on('updated', () => {
    if (win && !isMac) win.setTitleBarOverlay(overlayColors());
  });
}

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => globalShortcut.unregisterAll());

// ---- background clicker -------------------------------------------------------------------

// KeyboardEvent.key -> Electron accelerator.
const ACCELERATOR = {
  PageDown: 'PageDown', PageUp: 'PageUp', ArrowRight: 'Right', ArrowLeft: 'Left',
  ArrowDown: 'Down', ArrowUp: 'Up', ' ': 'Space', Enter: 'Return',
};

function registerBackground() {
  if (!background.enabled || !win) return;
  for (const [action, key] of Object.entries(background.keys)) {
    const acc = ACCELERATOR[key];
    if (!acc || globalShortcut.isRegistered(acc)) continue;
    globalShortcut.register(acc, () => win && win.webContents.send('clicker', action, key));
  }
}

function unregisterBackground() {
  globalShortcut.unregisterAll();
}

// ---- IPC ----------------------------------------------------------------------------------

function toItem(p) {
  const ext = path.extname(p).slice(1).toLowerCase();
  return {
    path: p,
    url: pathToFileURL(p).href,
    name: path.basename(p, path.extname(p)),
    ext,
    kind: VIDEO.includes(ext) ? 'video' : 'audio',
  };
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

async function scanFolder(dir) {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { recursive: true, withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isFile() && !e.name.startsWith('.') && MEDIA.has(path.extname(e.name).slice(1).toLowerCase()))
    .map((e) => path.join(e.parentPath || e.path, e.name))
    .sort((a, b) => collator.compare(path.relative(dir, a), path.relative(dir, b)));
}

async function expand(paths) {
  const out = [];
  for (const p of paths) {
    let st;
    try { st = await fs.promises.stat(p); } catch { continue; }
    if (st.isDirectory()) out.push(...(await scanFolder(p)));
    else if (MEDIA.has(path.extname(p).slice(1).toLowerCase())) out.push(p);
  }
  return out.map(toItem);
}

ipcMain.handle('pick-files', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Add audio or video files',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Audio and video', extensions: [...MEDIA] },
      { name: 'Audio', extensions: AUDIO },
      { name: 'Video', extensions: VIDEO },
    ],
  });
  return r.canceled ? [] : expand(r.filePaths);
});

ipcMain.handle('pick-folder', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Add a folder of audio or video',
    properties: ['openDirectory', 'multiSelections'],
  });
  return r.canceled ? [] : expand(r.filePaths);
});

ipcMain.handle('expand-paths', (_e, paths) => expand(Array.isArray(paths) ? paths : []));

ipcMain.handle('paths-exist', (_e, paths) => (Array.isArray(paths) ? paths : []).map((p) => fs.existsSync(p)));

// Song.jpg next to Song.mp3. Looked up each time a track is cued, so a picture added later shows.
ipcMain.handle('picture-for', async (_e, mediaPath) => {
  const pic = await pictures.pictureFor(mediaPath);
  return pic ? `${pathToFileURL(pic.path).href}?v=${Math.round(pic.mtimeMs)}` : null;
});

ipcMain.handle('initial-paths', async () => {
  const items = await expand(pendingPaths);
  pendingPaths = [];
  return items;
});

ipcMain.on('settings', (_e, s) => {
  if (!s || typeof s !== 'object') return;
  if (['system', 'light', 'dark'].includes(s.theme)) nativeTheme.themeSource = s.theme;
  background = {
    enabled: !!s.backgroundClicker,
    keys: {
      go: ACCELERATOR[s.clickerKeys && s.clickerKeys.go] ? s.clickerKeys.go : 'PageDown',
      back: ACCELERATOR[s.clickerKeys && s.clickerKeys.back] ? s.clickerKeys.back : 'PageUp',
    },
  };
  unregisterBackground();
  if (win && !win.isFocused()) registerBackground();
});

// ---- updates ------------------------------------------------------------------------------

/** installer: an installed copy (NSIS); portable: the single .exe; page: anything else (macOS, dev). */
function installMode() {
  if (process.env.PORTABLE_EXECUTABLE_FILE) return 'portable';
  if (process.platform === 'win32' && app.isPackaged) return 'installer';
  return 'page';
}

const httpFetch = (url, opts = {}) => net.fetch(url, {
  ...opts,
  headers: { 'User-Agent': `ClickPlay/${VERSION}`, ...(opts.headers || {}) },
});

const allowedUrl = (u) => /^https:\/\//.test(u) || (!!process.env.CLICKPLAY_UPDATE_URL && /^http:\/\/127\.0\.0\.1[:/]/.test(u));

let latest = null;

ipcMain.handle('app-info', () => ({ version: VERSION, mode: installMode() }));

ipcMain.handle('update-check', async () => {
  try {
    latest = await updates.fetchLatest(httpFetch, UPDATE_URL);
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
  return {
    ok: true,
    current: VERSION,
    mode: installMode(),
    available: !!latest && updates.newer(latest.version, VERSION),
    release: latest && { version: latest.version, notes: latest.notes },
  };
});

ipcMain.handle('update-install', async () => {
  if (!latest) return { ok: false, error: 'Check for updates first.' };
  const mode = installMode();
  const asset = mode === 'page' ? null : updates.pickAsset(latest.assets, mode);
  if (!asset) {
    if (allowedUrl(latest.htmlUrl)) shell.openExternal(latest.htmlUrl);
    return { ok: true, action: 'page' };
  }
  if (!allowedUrl(asset.url)) return { ok: false, error: 'Unexpected download address.' };

  const dir = mode === 'portable' ? app.getPath('downloads') : path.join(app.getPath('temp'), 'ClickPlay-update');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, path.basename(asset.name));
  try {
    await updates.download(httpFetch, asset.url, file, {
      digest: asset.digest,
      size: asset.size,
      onProgress: (f) => win && win.webContents.send('update-progress', f),
    });
  } catch (e) {
    fs.rmSync(file, { force: true });
    return { ok: false, error: e.message || String(e) };
  }

  if (mode === 'portable') {
    shell.showItemInFolder(file);
    return { ok: true, action: 'saved', file };
  }
  // Start the installer on its own and step aside so it can replace this copy.
  spawn(file, [], { detached: true, stdio: 'ignore' }).unref();
  setTimeout(() => app.quit(), 400);
  return { ok: true, action: 'installing' };
});

ipcMain.on('keep-awake', (_e, on) => {
  if (on && sleepBlocker == null) sleepBlocker = powerSaveBlocker.start('prevent-display-sleep');
  if (!on && sleepBlocker != null) {
    powerSaveBlocker.stop(sleepBlocker);
    sleepBlocker = null;
  }
});
