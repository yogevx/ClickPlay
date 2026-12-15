// The renderer's only door to the system: file pickers, settings and clicker events.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('clickplay', {
  platform: process.platform,
  pickFiles: () => ipcRenderer.invoke('pick-files'),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  expandPaths: (paths) => ipcRenderer.invoke('expand-paths', paths),
  pathsExist: (paths) => ipcRenderer.invoke('paths-exist', paths),
  pictureFor: (path) => ipcRenderer.invoke('picture-for', path),
  initialPaths: () => ipcRenderer.invoke('initial-paths'),
  pathForFile: (file) => webUtils.getPathForFile(file),
  setSettings: (settings) => ipcRenderer.send('settings', settings),
  keepAwake: (on) => ipcRenderer.send('keep-awake', !!on),
  onOpenPaths: (cb) => ipcRenderer.on('open-paths', (_e, paths) => cb(paths)),
  onClicker: (cb) => ipcRenderer.on('clicker', (_e, action, key) => cb(action, key)),
  appInfo: () => ipcRenderer.invoke('app-info'),
  checkUpdate: () => ipcRenderer.invoke('update-check'),
  installUpdate: () => ipcRenderer.invoke('update-install'),
  onUpdateProgress: (cb) => ipcRenderer.on('update-progress', (_e, f) => cb(f)),
});
