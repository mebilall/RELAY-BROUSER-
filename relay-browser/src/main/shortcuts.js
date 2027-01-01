/**
 * Chrome's keyboard shortcuts. Handled in `before-input-event` on every
 * webContents (pages, browser UI and overlays) so they work no matter where
 * focus is.
 */
function comboOf(input) {
  const parts = [];
  const mod = process.platform === 'darwin' ? input.meta : input.control;
  if (mod) parts.push('Mod');
  if (process.platform === 'darwin' && input.control) parts.push('Ctrl');
  if (input.alt) parts.push('Alt');
  if (input.shift) parts.push('Shift');
  let key = input.key.length === 1 ? input.key.toUpperCase() : input.key;
  if (input.code?.startsWith('Digit')) key = input.code.slice(5);
  if (input.code === 'Equal' || key === '+') key = '=';
  if (input.code === 'Minus') key = '-';
  if (input.code === 'NumpadAdd') key = '=';
  if (input.code === 'NumpadSubtract') key = '-';
  if (input.code === 'Numpad0') key = '0';
  parts.push(key);
  return parts.join('+');
}

function handleShortcut(shell, event, input, { tab, overlay }) {
  if (input.type !== 'keyDown') return;
  const combo = comboOf(input);
  const active = shell.activeTab;
  const ctx = shell.ctx;
  const inPage = !!tab;

  const actions = {
    'Mod+T': () => shell.createTab({ url: 'browser://newtab/' }),
    'Mod+Shift+T': () => shell.reopenClosedTab(),
    'Mod+N': () => ctx.windows.create(),
    'Mod+Shift+N': () => ctx.windows.create({ incognito: true }),
    'Mod+W': () => active && shell.closeTab(active.id),
    'Mod+F4': () => active && shell.closeTab(active.id),
    'Mod+Shift+W': () => shell.win.close(),
    'Mod+Tab': () => cycle(shell, 1),
    'Mod+PageDown': () => cycle(shell, 1),
    'Mod+Shift+Tab': () => cycle(shell, -1),
    'Mod+PageUp': () => cycle(shell, -1),
    'Mod+Shift+PageDown': () => active && shell.moveTab(active.id, shell.indexOf(active.id) + 1),
    'Mod+Shift+PageUp': () => active && shell.moveTab(active.id, Math.max(0, shell.indexOf(active.id) - 1)),
    'Mod+9': () => shell.tabs.length && shell.activateTab(shell.tabs[shell.tabs.length - 1].id),
    'Mod+L': () => shell.focusOmnibox(),
    'Alt+D': () => shell.focusOmnibox(),
    F6: () => shell.focusOmnibox(),
    'Mod+K': () => focusSearch(shell),
    'Mod+E': () => focusSearch(shell),
    'Mod+R': () => active?.reload(),
    F5: () => active?.reload(),
    'Mod+Shift+R': () => active?.reload(true),
    'Shift+F5': () => active?.reload(true),
    'Mod+F5': () => active?.reload(true),
    'Alt+ArrowLeft': () => active?.goBack(),
    'Alt+ArrowRight': () => active?.goForward(),
    'Alt+Home': () => shell.goHome(),
    'Mod+F': () => shell.openFind(),
    'Mod+G': () => shell.lastFind && shell.find(shell.lastFind, { forward: true, findNext: true }),
    'Mod+Shift+G': () => shell.lastFind && shell.find(shell.lastFind, { forward: false, findNext: true }),
    F3: () => (shell.lastFind ? shell.find(shell.lastFind, { forward: true, findNext: true }) : shell.openFind()),
    'Shift+F3': () => shell.lastFind && shell.find(shell.lastFind, { forward: false, findNext: true }),
    'Mod+D': () => shell.ui.send('ui:bookmark-current'),
    'Mod+Shift+B': () => ctx.settings.setInternal('showBookmarksBar', !ctx.settings.get('showBookmarksBar')),
    'Mod+Shift+O': () => shell.openInternal('browser://bookmarks/'),
    'Mod+H': () => shell.openInternal('browser://history/'),
    'Mod+Y': () => process.platform !== 'darwin' && shell.openInternal('browser://history/'),
    'Mod+J': () => shell.openInternal('browser://downloads/'),
    'Mod+Shift+Delete': () => shell.openInternal('browser://settings/?section=clear'),
    'Mod+P': () => active?.wc.print(),
    'Mod+S': () => shell.savePage(),
    'Mod+U': () => active && shell.createTab({ url: `view-source:${active.wc.getURL()}`, partition: active.partition, openerId: active.id }),
    F12: () => shell.toggleDevTools(),
    'Mod+Shift+I': () => shell.toggleDevTools(),
    'Mod+Shift+J': () => shell.toggleDevTools(),
    'Mod+Shift+C': () => active && active.wc.openDevTools({ mode: 'undocked' }),
    'Mod+=': () => active?.zoom(1),
    'Mod+Shift+=': () => active?.zoom(1),
    'Mod+-': () => active?.zoom(-1),
    'Mod+0': () => active?.zoom(0),
    F11: () => shell.win.setFullScreen(!shell.win.isFullScreen()),
    'Mod+Shift+A': () => shell.ui.send('ui:open-tab-search'),
    'Mod+Shift+M': () => active && shell.toggleMute(active.id),
    'Alt+F': () => shell.ui.send('ui:open-app-menu'),
    'Alt+E': () => shell.ui.send('ui:open-app-menu'),
    'Alt+Shift+S': () => active?.appId && shell.switchAppAccount(active.appId, { tabId: active.id }),
    'Shift+Escape': () => shell.openInternal('browser://about/'),
  };

  for (let i = 1; i <= 8; i++) {
    actions[`Mod+${i}`] = () => shell.tabs[i - 1] && shell.activateTab(shell.tabs[i - 1].id);
  }

  if (combo === 'Escape') {
    if (overlay?.kind === 'find') return;
    if (shell.popup.visible && shell.popup.type !== 'omnibox' && shell.popup.type !== 'hovercard') {
      event.preventDefault();
      return shell.popup.hide();
    }
    if (shell.findBar.visible && inPage) {
      event.preventDefault();
      return shell.closeFind();
    }
    if (inPage && active?.loading) active.wc.stop();
    return;
  }

  // Backspace-free: Chrome no longer navigates back on Backspace.
  const action = actions[combo];
  if (!action) return;
  // Let the find bar keep its own Enter/F3 semantics; everything else is global.
  event.preventDefault();
  action();
}

function focusSearch(shell) {
  shell.ui.focus();
  shell.ui.send('ui:focus-omnibox', { select: true, text: '' });
}

function cycle(shell, dir) {
  const visible = shell.tabs.filter((t) => !t.groupId || !shell.groups.get(t.groupId)?.collapsed || t.id === shell.activeId);
  if (!visible.length) return;
  const i = visible.findIndex((t) => t.id === shell.activeId);
  const next = visible[(i + dir + visible.length) % visible.length];
  shell.activateTab(next.id);
}

module.exports = { handleShortcut, comboOf };
