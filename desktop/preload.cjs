const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("suite", {
  view: () => ipcRenderer.invoke("suite:view"),
  scan: () => ipcRenderer.invoke("suite:scan"),
  refresh: () => ipcRenderer.invoke("suite:refresh"),
  open: (id, kind) => ipcRenderer.invoke("suite:open", id, kind),
  installed: (id, version) => ipcRenderer.invoke("suite:installed", id, version),
  settings: (key, enabled) => ipcRenderer.invoke("suite:settings", key, enabled),
  desktopUpdate: () => ipcRenderer.invoke("suite:desktop-update"),
});
