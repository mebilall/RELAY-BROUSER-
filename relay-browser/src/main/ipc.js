const { ipcMain, app, shell: electronShell, session, dialog } = require('electron');
const menus = require('./menus');
const { listProfiles, runImport } = require('./chrome-import');
const { hostOf, isInternal } = require('./util');
const { MAIN_PARTITION } = require('./apps');

function registerIpc(ctx) {
  const { windows, settings, apps, history, bookmarks, downloads, extensions, suggest } = ctx;

  // ------------------------------------------------------------ browser UI
  const uiShell = (event) => windows.fromUi(event.sender);

  ipcMain.handle('ui:init', (event) => {
    const shell = uiShell(event);
    if (!shell) return null;
    return {
      windowId: shell.id,
      incognito: shell.incognito,
      platform: process.platform,
      settings: settings.all(),
      bookmarks: withFavicons(bookmarks.tree(), history),
      state: shell.snapshot(),
    };
  });

  ipcMain.handle('ui:omnibox-query', (event, text) => (uiShell(event) ? suggest.local(String(text || '').slice(0, 2000)) : null));
  ipcMain.handle('ui:omnibox-remote', (event, text) => (uiShell(event) ? suggest.remote(String(text || '').slice(0, 500)) : []));

  ipcMain.on('ui:cmd', (event, cmd, arg = {}) => {
    const shell = uiShell(event);
    if (!shell || shell.closed) return;
    const tab = Number.isInteger(arg.id) ? shell.getTab(arg.id) : shell.activeTab;
    switch (cmd) {
      case 'new-tab':
        return shell.createTab({ url: 'browser://newtab/', groupId: arg.groupId });
      case 'activate':
        return tab && shell.activateTab(tab.id);
      case 'close':
        return tab && shell.closeTab(tab.id);
      case 'move':
        return tab && shell.moveTab(tab.id, arg.index | 0, arg.groupId === undefined ? undefined : arg.groupId || null);
      case 'tab-menu':
        return tab && menus.tabMenu(shell, tab.id, arg);
      case 'account-menu':
        return tab && shell.accountMenu(tab.id, arg);
      case 'mute':
        return tab && shell.toggleMute(tab.id);
      case 'back':
        return shell.activeTab?.goBack();
      case 'forward':
        return shell.activeTab?.goForward();
      case 'reload':
        return shell.activeTab?.reload(!!arg.hard);
      case 'stop':
        return shell.activeTab?.wc.stop();
      case 'home':
        return shell.goHome();
      case 'nav-history':
        return shell.navHistoryMenu(arg.direction === 'forward' ? 'forward' : 'back', arg);
      case 'navigate':
        return shell.navigate(String(arg.input || ''), { disposition: arg.disposition, inline: arg.inline || null });
      case 'omnibox-dropdown':
        return shell.showOmniboxDropdown(arg.rect, arg.data);
      case 'omnibox-hide':
        return shell.hideOmniboxDropdown();
      case 'group-collapse': {
        const g = shell.groups.get(arg.gid);
        return g && shell.setGroupCollapsed(arg.gid, !g.collapsed);
      }
      case 'group-menu':
        return menus.groupMenu(shell, arg.gid, arg);
      case 'group-editor': {
        const g = shell.groups.get(arg.gid);
        if (!g) return;
        return shell.showPopup('group-editor', { ...g }, { x: arg.x, y: arg.y, width: 320, height: 200 });
      }
      case 'bookmark-toggle': {
        if (!tab) return;
        const url = tab.displayUrl();
        let node = bookmarks.findByUrl(url);
        if (!node) node = bookmarks.add({ url, title: tab.title || url, parentId: 'bar' });
        shell.scheduleState();
        return shell.showPopup(
          'bookmark',
          { id: node.id, title: node.title, url: node.url, folders: folderList(bookmarks), parentId: bookmarks.find(node.id)?.parent?.id },
          { x: arg.x, y: arg.y, width: 340, height: 220, align: 'right' },
        );
      }
      case 'edit-bookmark': {
        const found = bookmarks.find(arg.bookmarkId);
        if (!found) return;
        return shell.showPopup(
          'bookmark',
          { id: found.node.id, title: found.node.title, url: found.node.url || '', folder: found.node.type === 'folder', folders: folderList(bookmarks), parentId: found.parent?.id },
          { x: arg.x, y: arg.y, width: 340, height: 220 },
        );
      }
      case 'bookmark-open': {
        const found = bookmarks.find(arg.bookmarkId);
        if (!found || found.node.type !== 'url') return;
        if (arg.disposition === 'background') return shell.createTab({ url: found.node.url, active: false });
        if (arg.disposition === 'new-tab') return shell.createTab({ url: found.node.url });
        return shell.activeTab?.navigate(found.node.url);
      }
      case 'bookmark-menu':
        return menus.bookmarkItemMenu(shell, arg.bookmarkId, arg);
      case 'bookmark-folder':
        return menus.bookmarkFolderMenu(shell, arg.bookmarkId, arg);
      case 'bookmark-move':
        return bookmarks.move(arg.bookmarkId, arg.parentId || 'bar', arg.index | 0);
      case 'bookmark-drop-url':
        if (typeof arg.url === 'string' && /^https?:/.test(arg.url)) bookmarks.add({ url: arg.url, title: arg.title || arg.url, parentId: 'bar', index: arg.index });
        return;
      case 'app-menu':
        return menus.appMenu(shell, arg);
      case 'extensions-menu':
        return menus.extensionsMenu(shell, arg);
      case 'tab-search':
        return shell.showPopup(
          'tab-search',
          { tabs: windows.allTabs().map((t) => ({ ...t.snapshot(), windowId: t.shell.id, current: t.shell === shell })), closed: shell.closedTabs.slice(-10).reverse() },
          { x: arg.x, y: arg.y, width: 380, height: 440 },
        );
      case 'downloads':
        return shell.showPopup('downloads', { items: downloads.list().slice(0, 6) }, { x: arg.x, y: arg.y, width: 360, height: 300, align: 'right' });
      case 'site-info': {
        if (!tab) return;
        const url = tab.displayUrl();
        const origin = safeOrigin(url);
        return shell.showPopup(
          'siteinfo',
          {
            url,
            host: hostOf(url),
            secure: /^https:/.test(url),
            internal: isInternal(url),
            account: tab.account ? { label: tab.account.label, color: tab.account.color } : null,
            permissions: settings.get('sitePermissions')[origin] || {},
            origin,
          },
          { x: arg.x, y: arg.y, width: 340, height: 260 },
        );
      }
      case 'top-height':
        return shell.setTopHeight(Number(arg.height) || 0);
      case 'anchors':
        shell.anchors = arg;
        return;
      case 'hover':
        return shell.showHoverCard(arg.id, arg.rect);
      case 'hover-end':
        return shell.hideHoverCard();
      case 'zoom':
        return shell.activeTab?.zoom(arg.dir | 0);
      case 'zoom-bubble':
        return shell.activeTab && shell.showZoomBubble(shell.activeTab);
      case 'detach':
        return tab && shell.moveTabToNewWindow(tab.id);
      case 'omnibox-remove':
        if (typeof arg.url === 'string') history.deleteUrl(arg.url);
        return;
      case 'focus-content':
        return shell.activeTab?.wc.focus();
      case 'open-internal':
        if (typeof arg.url === 'string' && isInternal(arg.url)) shell.openInternal(arg.url);
        return;
      case 'open-url':
        if (typeof arg.url === 'string') shell.createTab({ url: arg.url });
        return;
      case 'switch-account':
        return arg.appId && shell.switchAppAccount(arg.appId, { tabId: arg.tabId });
      case 'window':
        if (arg.action === 'minimize') shell.win.minimize();
        else if (arg.action === 'maximize') shell.win.isMaximized() ? shell.win.unmaximize() : shell.win.maximize();
        else if (arg.action === 'close') shell.win.close();
        return;
      default:
        return;
    }
  });

  // ------------------------------------------------------------ overlays
  ipcMain.on('overlay:resize', (event, size) => {
    const found = windows.fromOverlay(event.sender);
    if (found && size && Number.isFinite(size.height)) found.overlay.resize(size);
  });

  ipcMain.on('overlay:action', (event, type, action, data = {}) => {
    const found = windows.fromOverlay(event.sender);
    if (!found) return;
    const { shell, overlay } = found;
    if (action === 'dismiss' || (action === 'close' && type !== 'find' && type !== 'tab-search')) return overlay.hide();
    switch (`${type}:${action}`) {
      case 'omnibox:select':
        shell.ui.send('ui:omnibox-select', data);
        return;
      case 'omnibox:remove':
        if (typeof data.url === 'string') history.deleteUrl(data.url);
        shell.ui.send('ui:omnibox-refresh');
        return;
      case 'find:find':
        return shell.find(String(data.text || ''), { forward: data.forward !== false, findNext: !!data.findNext });
      case 'find:close':
        return shell.closeFind();
      case 'group-editor:update':
        return shell.updateGroup(data.id, data);
      case 'group-editor:ungroup':
        overlay.hide();
        return shell.ungroup(data.id);
      case 'group-editor:close-group':
        overlay.hide();
        return shell.closeGroup(data.id);
      case 'group-editor:new-tab':
        overlay.hide();
        return menus.newTabInGroup(shell, data.id);
      case 'bookmark:save':
        bookmarks.update(data.id, { title: data.title, url: data.url });
        if (data.parentId) bookmarks.move(data.id, data.parentId);
        overlay.hide();
        return shell.scheduleState();
      case 'bookmark:remove':
        bookmarks.remove(data.id);
        overlay.hide();
        return shell.scheduleState();
      case 'bookmark:manager':
        overlay.hide();
        return shell.openInternal('browser://bookmarks/');
      case 'tab-search:activate': {
        overlay.hide();
        const target = windows.shells.find((s) => s.id === data.windowId) || shell;
        target.activateTab(data.id);
        target.win.focus();
        return;
      }
      case 'tab-search:close': {
        const target = windows.shells.find((s) => s.id === data.windowId) || shell;
        target.closeTab(data.id);
        return overlay.update({ type: 'tab-search', data: { tabs: windows.allTabs().map((t) => ({ ...t.snapshot(), windowId: t.shell.id, current: t.shell === shell })), closed: shell.closedTabs.slice(-10).reverse() } });
      }
      case 'tab-search:reopen':
        overlay.hide();
        return shell.reopenClosedTab();
      case 'downloads:action':
        downloads.action(data.id, data.action);
        return overlay.update({ type: 'downloads', data: { items: downloads.list().slice(0, 6) } });
      case 'downloads:all':
        overlay.hide();
        return shell.openInternal('browser://downloads/');
      case 'permission:decide':
        return shell.resolvePermission(!!data.allow, data.remember !== false);
      case 'siteinfo:reset': {
        const all = settings.get('sitePermissions');
        delete all[data.origin];
        settings.store.save();
        overlay.hide();
        return shell.activeTab?.reload();
      }
      case 'siteinfo:settings':
        overlay.hide();
        return shell.openInternal('browser://settings/?section=privacy');
      case 'siteinfo:clear-cookies': {
        const tab = shell.activeTab;
        overlay.hide();
        if (!tab || !data.origin) return;
        session
          .fromPartition(tab.partition)
          .clearStorageData({ origin: data.origin })
          .then(() => tab.reload());
        return;
      }
      case 'zoom:zoom':
        return shell.activeTab?.zoom(data.dir | 0);
      case 'toast:manage-app':
        overlay.hide();
        return shell.openInternal(`browser://newtab/?manage=${encodeURIComponent(data.appId || '')}`);
      case 'any:close':
        return overlay.hide();
      default:
        return;
    }
  });

  // ------------------------------------------------------------ tab pages (swipe navigation)
  ipcMain.handle('tab:config', () => ({ swipe: settings.get('swipeNavigation') }));
  ipcMain.on('tab:swipe', (event, direction) => {
    const found = windows.findTab(event.sender);
    if (!found || !settings.get('swipeNavigation')) return;
    if (direction === 'back') found.tab.goBack();
    else if (direction === 'forward') found.tab.goForward();
  });

  // ------------------------------------------------------------ internal pages (browser://)
  const internal = {
    'settings:get': () => settings.all(),
    'settings:set': ({ key, value }) => {
      const ok = settings.setFromUser(key, value);
      return { ok, settings: settings.all() };
    },
    'settings:pick-download-folder': async ({ shell }) => {
      const result = await dialog.showOpenDialog(shell.win, { properties: ['openDirectory', 'createDirectory'], defaultPath: settings.get('downloadPath') });
      if (!result.canceled && result.filePaths[0]) settings.setInternal('downloadPath', result.filePaths[0]);
      return settings.all();
    },
    'settings:set-default-browser': () => {
      const ok = app.setAsDefaultProtocolClient('http') && app.setAsDefaultProtocolClient('https');
      if (process.platform === 'win32') electronShell.openExternal('ms-settings:defaultapps');
      return { ok };
    },
    'settings:clear-site-permissions': () => {
      settings.clearSitePermissions();
      return true;
    },
    'browsing-data:clear': async ({ data }) => clearBrowsingData(ctx, data || {}),

    'apps:list': () => ({ apps: apps.list(), labels: apps.knownAccountLabels(), settings: settings.all() }),
    'apps:add': ({ data }) => apps.add(data || {}),
    'apps:update': ({ data }) => apps.update(data?.id, data || {}),
    'apps:remove': ({ data }) => apps.remove(data?.id),
    'apps:reorder': ({ data }) => apps.reorder(data?.ids),
    'apps:add-account': ({ data }) => apps.addAccount(data?.appId, data?.label, { reusePartitionOf: data?.shareWith || undefined }),
    'apps:rename-account': ({ data }) => apps.renameAccount(data?.appId, data?.accountId, data?.label),
    'apps:remove-account': ({ data }) => apps.removeAccount(data?.appId, data?.accountId, { clearData: !!data?.clearData }),
    'apps:move-account': ({ data }) => apps.moveAccount(data?.appId, data?.accountId, data?.direction),
    'apps:set-active': ({ data }) => apps.setActiveAccount(data?.appId, data?.accountId),
    'apps:clear-limit': ({ data }) => apps.clearLimit(data?.appId, data?.accountId),
    'apps:mark-limited': ({ data }) => apps.markLimited(data?.appId, data?.accountId),
    'apps:open': ({ shell, data }) => {
      shell.openApp(data?.appId, { count: data?.count, accountId: data?.accountId, newTab: !!data?.newTab, background: !!data?.background });
      return true;
    },
    'apps:switch': ({ shell, data }) => !!shell.switchAppAccount(data?.appId),
    'apps:sign-in': ({ shell, data }) => {
      const acct = apps.accountFor(data?.appId, data?.accountId);
      const appDef = apps.get(data?.appId);
      if (!acct || !appDef) return false;
      shell.createTab({ url: appDef.url, partition: acct.partition, appId: appDef.id, accountId: acct.id });
      return true;
    },

    'history:search': ({ data }) => history.search(data?.query || '', { limit: Math.min(1000, data?.limit || 300), before: data?.before || Infinity }),
    'history:delete': ({ data }) => history.deleteVisits(Array.isArray(data?.items) ? data.items.slice(0, 5000) : []),
    'history:clear': ({ data }) => history.clear(Number(data?.sinceMs) || 0),
    'history:top': () => history.top(8),

    'bookmarks:tree': () => bookmarks.tree(),
    'bookmarks:add': ({ data }) => bookmarks.add(data || {}),
    'bookmarks:update': ({ data }) => bookmarks.update(data?.id, data || {}),
    'bookmarks:remove': ({ data }) => bookmarks.remove(data?.id),
    'bookmarks:move': ({ data }) => bookmarks.move(data?.id, data?.parentId, data?.index),

    'downloads:list': () => downloads.list(),
    'downloads:action': ({ data }) => downloads.action(data?.id, data?.action),
    'downloads:clear': () => downloads.clear(),
    'downloads:open-folder': () => electronShell.openPath(settings.get('downloadPath')).then(() => true),

    'extensions:list': () => extensions.list(),
    'extensions:remove': ({ data }) => extensions.remove(data?.id),
    'extensions:load-unpacked': ({ shell }) => extensions.loadUnpackedFromDialog(shell.win),
    'extensions:install': async ({ data }) => {
      if (!/^[a-p]{32}$/.test(data?.id || '')) return { ok: false, error: 'Invalid extension ID' };
      try {
        await extensions.install(data.id);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },

    'import:profiles': () => listProfiles(),
    'import:run': async ({ data }) =>
      runImport(ctx, {
        profiles: Array.isArray(data?.profiles) ? data.profiles : [],
        bookmarks: !!data?.bookmarks,
        history: !!data?.history,
        extensions: !!data?.extensions,
        accounts: !!data?.accounts,
      }),

    'about:info': () => ({
      version: app.getVersion(),
      chrome: process.versions.chrome,
      electron: process.versions.electron,
      v8: process.versions.v8,
      platform: `${process.platform} ${process.arch}`,
      userData: app.getPath('userData'),
      metrics: app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, name: m.name || '', memory: m.memory?.workingSetSize || 0, cpu: m.cpu?.percentCPUUsage || 0 })),
      tabs: windows.allTabs().map((t) => ({ id: t.id, title: t.title, pid: t.wc.isDestroyed() ? 0 : t.wc.getOSProcessId(), windowId: t.shell.id })),
    }),
    'about:end-process': ({ data }) => {
      const tab = windows.allTabs().find((t) => t.id === data?.tabId);
      if (tab && !tab.wc.isDestroyed()) tab.wc.forcefullyCrashRenderer();
      return true;
    },

    'tab:open': ({ shell, data }) => {
      if (typeof data?.url !== 'string') return false;
      shell.createTab({ url: data.url, active: !data.background });
      return true;
    },
    'shortcuts:list': () => null,
  };

  ipcMain.handle('internal', async (event, name, data) => {
    const frame = event.senderFrame;
    if (!frame || frame !== event.sender.mainFrame || !isInternal(frame.url)) throw new Error('Not allowed');
    const found = windows.findTab(event.sender);
    if (!found) throw new Error('Unknown tab');
    const handler = internal[name];
    if (!handler) throw new Error(`Unknown call ${name}`);
    return handler({ shell: found.shell, tab: found.tab, data });
  });

  // ------------------------------------------------------------ change fan-out
  apps.on('changed', () => windows.broadcast('evt:apps-changed'));
  history.on('changed', () => windows.broadcast('evt:history-changed'));
  bookmarks.on('changed', () => {
    windows.broadcast('evt:bookmarks-changed', withFavicons(bookmarks.tree(), history));
    windows.refreshAllStates();
  });
  let downloadsTimer = null;
  downloads.on('changed', () => {
    if (downloadsTimer) return;
    downloadsTimer = setTimeout(() => {
      downloadsTimer = null;
      windows.broadcast('evt:downloads-changed');
      windows.refreshAllStates();
      for (const s of windows.shells) if (s.popup.type === 'downloads') s.popup.update({ type: 'downloads', data: { items: downloads.list().slice(0, 6) } });
    }, 250);
  });
  downloads.on('started', () => {
    const shell = windows.focusedOrFirst();
    if (shell) shell.ui.send('ui:download-started');
  });
  extensions.on('changed', () => windows.broadcast('evt:extensions-changed'));
  settings.on('changed', (key) => {
    windows.broadcast('evt:settings-changed', settings.all());
    if (key === 'theme') for (const s of windows.shells) s.applyTheme();
    if (key === 'spellcheck') ctx.sessions.setSpellcheck(settings.get('spellcheck'));
  });
}

function withFavicons(tree, history) {
  const decorate = (node) =>
    node.type === 'folder' ? { ...node, children: node.children.map(decorate) } : { ...node, favicon: history.faviconFor(node.url) };
  return { bar: decorate(tree.bar), other: decorate(tree.other) };
}

function folderList(bookmarks) {
  const out = [];
  for (const { node } of bookmarks.walk()) if (node.type === 'folder') out.push({ id: node.id, title: node.title });
  return out;
}

function safeOrigin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

async function clearBrowsingData(ctx, opts) {
  const range = Number(opts.sinceMs) || 0;
  const partitions = opts.allAccounts ? [...new Set([MAIN_PARTITION, ...ctx.apps.allPartitions()])] : [MAIN_PARTITION];
  const types = [];
  if (opts.cookies) types.push('cookies', 'localStorage', 'indexdb', 'serviceworkers', 'cachestorage', 'websql', 'filesystem', 'shadercache');
  for (const p of partitions) {
    const ses = ctx.sessions.get(p);
    if (opts.cache) await ses.clearCache();
    if (types.length) {
      await ses.clearStorageData({ storages: types });
    }
  }
  if (opts.history) ctx.history.clear(range);
  if (opts.downloads) ctx.downloads.clear();
  return { ok: true };
}

module.exports = { registerIpc };
