const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overlay', {
  onRender: (callback) => ipcRenderer.on('overlay:render', (_e, payload) => callback(payload)),
  onFocusInput: (callback) => ipcRenderer.on('overlay:focus-input', () => callback()),
  resize: (width, height) => ipcRenderer.send('overlay:resize', { width, height }),
  action: (type, action, data) => ipcRenderer.send('overlay:action', String(type), String(action), data ?? {}),
});
