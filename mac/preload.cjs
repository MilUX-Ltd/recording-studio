const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('studio', {
  ask: (what, detail) => ipcRenderer.invoke(what, detail),
  onState: (fn) => ipcRenderer.on('state', (_e, state) => fn(state)),
});
