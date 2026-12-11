const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("suite", {
  view: () => ipcRenderer.invoke("suite:view"),
  scan: () => ipcRenderer.invoke("suite:scan"),
  refresh: () => ipcRenderer.invoke("suite:refresh"),
  open: (id, kind) => ipcRenderer.invoke("suite:open", id, kind),
  install: (id) => ipcRenderer.invoke("suite:install", id),
  updateAll: () => ipcRenderer.invoke("suite:update-all"),
  onProgress: (callback) => { ipcRenderer.on("suite:progress", (_event, id, progress) => callback(id, progress)); },
  onState: (callback) => { ipcRenderer.on("suite:state", (_event, state) => callback(state)); },
  installed: (id, version) => ipcRenderer.invoke("suite:installed", id, version),
  settings: (key, enabled) => ipcRenderer.invoke("suite:settings", key, enabled),
  desktopUpdate: () => ipcRenderer.invoke("suite:desktop-update"),
  onSelfUpdateProgress: (callback) => {
    ipcRenderer.on("suite:self-update-progress", (_event, message) => callback(message));
  },
});
