const { contextBridge, ipcRenderer } = require('electron');

try {
  // Provides the <browser-action-list> element (extension icons in the toolbar).
  require('electron-chrome-extensions/browser-action').injectBrowserAction();
} catch (err) {
  console.warn('browser actions unavailable', err);
}

const EVENTS = new Set([
  'ui:state',
  'ui:window-state',
  'ui:focus-omnibox',
  'ui:omnibox-select',
  'ui:omnibox-refresh',
  'ui:omnibox-dropdown-hidden',
  'ui:toast',
  'ui:open-group-editor',
  'ui:open-tab-search',
  'ui:open-app-menu',
  'ui:bookmark-current',
  'ui:edit-bookmark',
  'ui:download-started',
  'evt:settings-changed',
  'evt:bookmarks-changed',
  'evt:apps-changed',
]);

contextBridge.exposeInMainWorld('shell', {
  init: () => ipcRenderer.invoke('ui:init'),
  cmd: (name, arg) => ipcRenderer.send('ui:cmd', String(name), arg ?? {}),
  query: (text) => ipcRenderer.invoke('ui:omnibox-query', text),
  remote: (text) => ipcRenderer.invoke('ui:omnibox-remote', text),
  on: (channel, callback) => {
    if (!EVENTS.has(channel)) throw new Error(`Unknown channel ${channel}`);
    const listener = (_event, ...args) => callback(...args);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});
