const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("suite", {
  view: () => ipcRenderer.invoke("suite:view"),
  refresh: () => ipcRenderer.invoke("suite:refresh"),
  open: (id, kind) => ipcRenderer.invoke("suite:open", id, kind),
  installed: (id, version) => ipcRenderer.invoke("suite:installed", id, version),
});
