const { Menu, app, nativeImage, clipboard } = require('electron');
const { GROUP_COLORS } = require('./shell');

const mod = process.platform === 'darwin' ? 'Cmd' : 'Ctrl';

function popup(shell, template, pos) {
  Menu.buildFromTemplate(template).popup({ window: shell.win, x: Math.round(pos?.x ?? 0), y: Math.round(pos?.y ?? 0) });
}

function groupLabel(group) {
  return group.title || `Unnamed group (${group.color})`;
}

function tabMenu(shell, id, pos) {
  const tab = shell.getTab(id);
  if (!tab) return;
  const index = shell.indexOf(id);
  const groups = [...shell.groups.values()].filter((g) => g.id !== tab.groupId);
  const appDef = tab.appId ? shell.ctx.apps.get(tab.appId) : null;
  const template = [
    { label: 'New tab to the right', click: () => shell.createTab({ url: 'browser://newtab/', index: index + 1, groupId: tab.groupId }) },
    groups.length
      ? {
          label: 'Add tab to group',
          enabled: !tab.pinned,
          submenu: [
            { label: 'New group', click: () => shell.createGroup([id], { openEditor: true }) },
            { type: 'separator' },
            ...groups.map((g) => ({ label: groupLabel(g), click: () => shell.addTabsToGroup([id], g.id) })),
          ],
        }
      : { label: 'Add tab to new group', enabled: !tab.pinned, click: () => shell.createGroup([id], { openEditor: true }) },
    { label: 'Remove from group', visible: !!tab.groupId, click: () => shell.removeFromGroup([id]) },
    { label: 'Move tab to new window', enabled: shell.tabs.length > 1, click: () => shell.moveTabToNewWindow(id) },
    { type: 'separator' },
  ];
  if (appDef) {
    const now = Date.now();
    template.push(
      {
        label: `${appDef.name} account`,
        submenu: appDef.accounts.map((a) => ({
          label: a.limitedUntil > now ? `${a.label} (resting)` : a.label,
          type: 'radio',
          checked: a.id === tab.accountId,
          click: () => a.id !== tab.accountId && shell.switchTabToAccount(id, a.id),
        })),
      },
      { label: 'Limit reached \u2014 next account', accelerator: 'Alt+Shift+S', registerAccelerator: false, click: () => shell.switchAppAccount(appDef.id, { tabId: id }) },
      { type: 'separator' },
    );
  }
  template.push(
    { label: 'Reload', accelerator: `${mod}+R`, registerAccelerator: false, click: () => tab.reload() },
    { label: 'Duplicate', click: () => shell.duplicateTab(id) },
    { label: tab.pinned ? 'Unpin' : 'Pin', click: () => shell.togglePin(id) },
    { label: tab.wc.isAudioMuted() ? 'Unmute site' : 'Mute site', click: () => shell.toggleMute(id) },
    { label: 'Copy link', click: () => clipboard.writeText(tab.displayUrl()) },
    { type: 'separator' },
    { label: 'Close', accelerator: `${mod}+W`, registerAccelerator: false, click: () => shell.closeTab(id) },
    { label: 'Close other tabs', enabled: shell.tabs.length > 1, click: () => shell.closeOtherTabs(id) },
    { label: 'Close tabs to the right', enabled: index < shell.tabs.length - 1, click: () => shell.closeTabsToRight(id) },
    { type: 'separator' },
    { label: 'Reopen closed tab', accelerator: `${mod}+Shift+T`, registerAccelerator: false, enabled: shell.closedTabs.length > 0, click: () => shell.reopenClosedTab() },
  );
  popup(shell, template, pos);
}

function groupMenu(shell, gid, pos) {
  const group = shell.groups.get(gid);
  if (!group) return;
  popup(
    shell,
    [
      { label: 'Edit name and color\u2026', click: () => shell.ui.send('ui:open-group-editor', gid) },
      { label: 'New tab in group', click: () => newTabInGroup(shell, gid) },
      { label: group.collapsed ? 'Expand group' : 'Collapse group', click: () => shell.setGroupCollapsed(gid, !group.collapsed) },
      {
        label: 'Color',
        submenu: GROUP_COLORS.map((c) => ({ label: c[0].toUpperCase() + c.slice(1), type: 'radio', checked: group.color === c, click: () => shell.updateGroup(gid, { color: c }) })),
      },
      { type: 'separator' },
      { label: 'Ungroup', click: () => shell.ungroup(gid) },
      { label: 'Move group to new window', click: () => moveGroupToNewWindow(shell, gid) },
      { label: 'Close group', click: () => shell.closeGroup(gid) },
    ],
    pos,
  );
}

function newTabInGroup(shell, gid) {
  const members = shell.tabs.filter((t) => t.groupId === gid);
  const last = members[members.length - 1];
  shell.createTab({ url: 'browser://newtab/', groupId: gid, index: shell.indexOf(last.id) + 1 });
}

function moveGroupToNewWindow(shell, gid) {
  const group = shell.groups.get(gid);
  const members = shell.tabs.filter((t) => t.groupId === gid);
  if (!group || !members.length || members.length === shell.tabs.length) return;
  const target = shell.ctx.windows.create({ empty: true, partition: shell.defaultPartition });
  const placeholder = target.tabs[0];
  for (const tab of members) {
    shell.adoptOut(tab);
    tab.shell = target;
    target.tabs.push(tab);
    target.ctx.extensions.addTab(tab, target.win);
  }
  target.groups.set(gid, { ...group });
  for (const tab of members) tab.groupId = gid;
  target.activateTab(members[0].id);
  target.closeTab(placeholder.id, { record: false });
  target.scheduleState();
}

function appMenu(shell, pos) {
  const ctx = shell.ctx;
  const active = shell.activeTab;
  const zoom = active ? Math.round(active.wc.getZoomFactor() * 100) : 100;
  popup(
    shell,
    [
      { label: 'New tab', accelerator: `${mod}+T`, registerAccelerator: false, click: () => shell.createTab({ url: 'browser://newtab/' }) },
      { label: 'New window', accelerator: `${mod}+N`, registerAccelerator: false, click: () => ctx.windows.create() },
      { label: 'New Incognito window', accelerator: `${mod}+Shift+N`, registerAccelerator: false, click: () => ctx.windows.create({ incognito: true }) },
      { type: 'separator' },
      {
        label: 'Apps & accounts',
        submenu: [
          ...ctx.apps.list().slice(0, 20).map((a) => ({
            label: `${a.name}  \u00b7  ${a.accounts[a.activeAccount]?.label || ''}`,
            icon: a.icon ? safeIcon(a.icon) : undefined,
            click: () => shell.openApp(a.id),
          })),
          { type: 'separator' },
          { label: 'Manage apps\u2026', click: () => shell.openInternal('browser://newtab/') },
        ],
      },
      {
        label: 'History',
        submenu: [
          { label: 'History', accelerator: `${mod}+H`, registerAccelerator: false, click: () => shell.openInternal('browser://history/') },
          { label: 'Reopen closed tab', accelerator: `${mod}+Shift+T`, registerAccelerator: false, enabled: shell.closedTabs.length > 0 || ctx.windows.globalClosed.length > 0, click: () => shell.reopenClosedTab() },
          { type: 'separator' },
          ...shell.closedTabs
            .slice(-8)
            .reverse()
            .map((t) => ({ label: (t.title || t.url).slice(0, 60), click: () => shell.createTab({ url: t.url, partition: t.partition, appId: t.appId, accountId: t.accountId }) })),
        ],
      },
      { label: 'Downloads', accelerator: `${mod}+J`, registerAccelerator: false, click: () => shell.openInternal('browser://downloads/') },
      {
        label: 'Bookmarks and lists',
        submenu: [
          { label: 'Bookmark this tab\u2026', accelerator: `${mod}+D`, registerAccelerator: false, click: () => shell.ui.send('ui:bookmark-current') },
          { label: 'Show bookmarks bar', type: 'checkbox', checked: ctx.settings.get('showBookmarksBar'), accelerator: `${mod}+Shift+B`, registerAccelerator: false, click: () => ctx.settings.setInternal('showBookmarksBar', !ctx.settings.get('showBookmarksBar')) },
          { label: 'Bookmark manager', accelerator: `${mod}+Shift+O`, registerAccelerator: false, click: () => shell.openInternal('browser://bookmarks/') },
          { label: 'Import bookmarks and settings\u2026', click: () => shell.openInternal('browser://settings/?section=import') },
        ],
      },
      { label: 'Extensions', submenu: [{ label: 'Manage extensions', click: () => shell.openInternal('browser://extensions/') }, { label: 'Visit Chrome Web Store', click: () => shell.createTab({ url: 'https://chromewebstore.google.com/' }) }] },
      { label: 'Clear browsing data\u2026', accelerator: `${mod}+Shift+Delete`, registerAccelerator: false, click: () => shell.openInternal('browser://settings/?section=privacy') },
      { type: 'separator' },
      {
        label: `Zoom  (${zoom}%)`,
        submenu: [
          { label: 'Zoom in', accelerator: `${mod}+Plus`, registerAccelerator: false, click: () => active?.zoom(1) },
          { label: 'Zoom out', accelerator: `${mod}+-`, registerAccelerator: false, click: () => active?.zoom(-1) },
          { label: 'Reset', accelerator: `${mod}+0`, registerAccelerator: false, click: () => active?.zoom(0) },
          { type: 'separator' },
          { label: 'Full screen', accelerator: 'F11', registerAccelerator: false, click: () => shell.win.setFullScreen(!shell.win.isFullScreen()) },
        ],
      },
      { type: 'separator' },
      { label: 'Print\u2026', accelerator: `${mod}+P`, registerAccelerator: false, click: () => active?.wc.print() },
      { label: 'Find and edit', submenu: [{ label: 'Find\u2026', accelerator: `${mod}+F`, registerAccelerator: false, click: () => shell.openFind() }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }] },
      {
        label: 'Cast, save, and share',
        submenu: [
          { label: 'Save page as\u2026', accelerator: `${mod}+S`, registerAccelerator: false, click: () => shell.savePage() },
          { label: 'Copy link', click: () => active && clipboard.writeText(active.displayUrl()) },
        ],
      },
      {
        label: 'More tools',
        submenu: [
          { label: 'Extensions', click: () => shell.openInternal('browser://extensions/') },
          { label: 'Delete browsing data\u2026', accelerator: `${mod}+Shift+Delete`, registerAccelerator: false, click: () => shell.openInternal('browser://settings/?section=clear') },
          { label: 'Task manager', accelerator: 'Shift+Esc', registerAccelerator: false, click: () => shell.openInternal('browser://about/') },
          { label: 'Developer tools', accelerator: `${mod}+Shift+I`, registerAccelerator: false, click: () => shell.toggleDevTools() },
        ],
      },
      { type: 'separator' },
      { label: 'Settings', click: () => shell.openInternal('browser://settings/') },
      { label: 'Help', submenu: [{ label: 'About Relay Browser', click: () => shell.openInternal('browser://about/') }, { label: 'Keyboard shortcuts', click: () => shell.openInternal('browser://about/?section=shortcuts') }] },
      { type: 'separator' },
      { label: 'Exit', click: () => app.quit() },
    ],
    pos,
  );
}

function safeIcon(dataUrl) {
  try {
    const img = nativeImage.createFromDataURL(dataUrl);
    return img.isEmpty() ? undefined : img.resize({ width: 16, height: 16 });
  } catch {
    return undefined;
  }
}

function bookmarkItemMenu(shell, id, pos) {
  const ctx = shell.ctx;
  const found = ctx.bookmarks.find(id);
  if (!found) return;
  const node = found.node;
  const template =
    node.type === 'url'
      ? [
          { label: 'Open in new tab', click: () => shell.createTab({ url: node.url, active: false }) },
          { label: 'Open in new window', click: () => ctx.windows.create({ url: node.url }) },
          { label: 'Open in Incognito window', click: () => ctx.windows.create({ url: node.url, incognito: true }) },
          { type: 'separator' },
          { label: 'Edit\u2026', click: () => shell.ui.send('ui:edit-bookmark', id) },
          { label: 'Copy link', click: () => clipboard.writeText(node.url) },
          { label: 'Delete', click: () => ctx.bookmarks.remove(id) },
        ]
      : [
          { label: 'Open all', click: () => node.children.filter((c) => c.type === 'url').forEach((c, i) => shell.createTab({ url: c.url, active: i === 0 })) },
          { type: 'separator' },
          { label: 'Rename\u2026', click: () => shell.ui.send('ui:edit-bookmark', id) },
          { label: 'Delete', click: () => ctx.bookmarks.remove(id) },
        ];
  template.push(
    { type: 'separator' },
    { label: 'Add page\u2026', click: () => shell.ui.send('ui:bookmark-current') },
    { label: 'Add folder', click: () => ctx.bookmarks.add({ type: 'folder', title: 'New folder', parentId: found.parent?.id || 'bar' }) },
    { type: 'separator' },
    { label: 'Show bookmarks bar', type: 'checkbox', checked: ctx.settings.get('showBookmarksBar'), click: () => ctx.settings.setInternal('showBookmarksBar', !ctx.settings.get('showBookmarksBar')) },
    { label: 'Bookmark manager', click: () => shell.openInternal('browser://bookmarks/') },
  );
  popup(shell, template, pos);
}

function bookmarkFolderMenu(shell, id, pos) {
  const found = shell.ctx.bookmarks.find(id);
  if (!found || found.node.type !== 'folder') return;
  const build = (nodes) =>
    nodes.length
      ? nodes.map((n) =>
          n.type === 'folder'
            ? { label: n.title, submenu: build(n.children) }
            : { label: (n.title || n.url).slice(0, 70), click: (_item, _win, event) => (event.ctrlKey || event.metaKey ? shell.createTab({ url: n.url, active: false }) : shell.activeTab?.navigate(n.url)) },
        )
      : [{ label: '(empty)', enabled: false }];
  popup(shell, build(found.node.children), pos);
}

function extensionsMenu(shell, pos) {
  const list = shell.ctx.extensions.list();
  popup(
    shell,
    [
      { label: list.length ? 'Extensions' : 'No extensions installed', enabled: false },
      ...list.map((e) => ({ label: e.name, icon: e.icon ? safeIcon(e.icon) : undefined, click: () => e.optionsUrl && shell.createTab({ url: e.optionsUrl }) })),
      { type: 'separator' },
      { label: 'Manage extensions', click: () => shell.openInternal('browser://extensions/') },
      { label: 'Find extensions in the Chrome Web Store', click: () => shell.createTab({ url: 'https://chromewebstore.google.com/' }) },
    ],
    pos,
  );
}

module.exports = { tabMenu, groupMenu, appMenu, bookmarkItemMenu, bookmarkFolderMenu, extensionsMenu, newTabInGroup };
